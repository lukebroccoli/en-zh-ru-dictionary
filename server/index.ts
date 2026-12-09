import { existsSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import type { BrowseMode, Lang } from '../shared/types';
import { DictionaryDB } from './db';
import { searchDictionary } from './search';
import { listOllamaModels, translateText, unloadOllamaModels } from './translate';
import { synthesizeSpeech } from './tts';
import { UserDB } from './user-db';

export interface AppConfig {
  dictDbPath?: string;
  userDbPath?: string;
  staticDir?: string;
  onShutdown?: () => void;
}

export interface DictionaryApp {
  fetch: (req: Request) => Promise<Response> | Response;
  close: () => void;
}

const VALID_LANGS = new Set<string>(['ru', 'en', 'zh']);
const VALID_BROWSE_MODES = new Set<string>(['popular', 'alpha', 'pos', 'random']);

function isLang(value: string | null | undefined): value is Lang {
  return typeof value === 'string' && VALID_LANGS.has(value);
}

function isBrowseMode(value: string | null | undefined): value is BrowseMode {
  return typeof value === 'string' && VALID_BROWSE_MODES.has(value);
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function parseOptionalInt(value: string | null): number | undefined {
  if (value === null || value === '') return undefined;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parsePositiveId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const n = Number.parseInt(raw, 10);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function dictUnavailableResponse(): Response {
  return json(
    {
      error: 'Dictionary database has not been built yet. Run "bun run build:db" first.',
    },
    503,
  );
}

async function parseJsonBody(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const parsed = await req.json();
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

export function createApp(config: AppConfig = {}): DictionaryApp {
  const dictDbPath =
    config.dictDbPath ??
    process.env.DICT_DB_PATH ??
    resolve(import.meta.dir, '../data/dictionary.sqlite');
  const userDbPath =
    config.userDbPath ??
    process.env.USER_DB_PATH ??
    resolve(import.meta.dir, '../data/user.sqlite');
  const staticDir = resolve(
    config.staticDir ?? process.env.STATIC_DIR ?? resolve(import.meta.dir, '../web/dist'),
  );

  let dictDb: DictionaryDB | null = null;
  const userDb = new UserDB(userDbPath);

  const getDictDb = (): DictionaryDB | null => {
    if (dictDb) return dictDb;
    if (!existsSync(dictDbPath)) return null;
    try {
      dictDb = new DictionaryDB(dictDbPath);
      return dictDb;
    } catch {
      return null;
    }
  };

  // Attempt eager open if file already exists
  getDictDb();

  const serveStatic = (pathname: string): Response => {
    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(pathname);
    } catch {
      return json({ error: 'Invalid URL path' }, 400);
    }

    const relPath = decodedPath.replace(/^\/+/, '');
    const candidate = resolve(staticDir, relPath || 'index.html');
    const safeRoot = staticDir.endsWith(sep) ? staticDir : `${staticDir}${sep}`;

    if (candidate !== staticDir && !candidate.startsWith(safeRoot)) {
      return json({ error: 'Forbidden' }, 403);
    }

    if (existsSync(candidate)) {
      try {
        if (statSync(candidate).isFile()) {
          return new Response(Bun.file(candidate));
        }
      } catch {
        // Fall through to SPA fallback
      }
    }

    const indexPath = resolve(staticDir, 'index.html');
    if (existsSync(indexPath)) {
      return new Response(Bun.file(indexPath));
    }

    return json({ error: 'Not found' }, 404);
  };

  const fetch = async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    const { pathname, searchParams } = url;
    const method = req.method.toUpperCase();

    if (!pathname.startsWith('/api/')) {
      if (method !== 'GET' && method !== 'HEAD') {
        return json({ error: 'Method not allowed' }, 405);
      }
      return serveStatic(pathname);
    }

    // GET /api/stats
    if (pathname === '/api/stats' && method === 'GET') {
      const db = getDictDb();
      if (!db) return dictUnavailableResponse();
      return json(db.getStats());
    }

    // GET /api/search
    if (pathname === '/api/search' && method === 'GET') {
      const db = getDictDb();
      if (!db) return dictUnavailableResponse();

      const q = searchParams.get('q') ?? '';
      const rawLang = searchParams.get('lang');
      let lang: Lang | 'all' = 'all';
      if (rawLang && rawLang !== 'all') {
        if (!isLang(rawLang)) {
          return json({ error: `Invalid lang: ${rawLang}` }, 400);
        }
        lang = rawLang;
      }

      const pos = searchParams.get('pos') ?? undefined;
      const limit = parseOptionalInt(searchParams.get('limit'));
      const offset = parseOptionalInt(searchParams.get('offset'));

      return json(
        searchDictionary(db.db, {
          q,
          lang,
          pos,
          limit,
          offset,
        }),
      );
    }

    // GET /api/entry/:id
    if (pathname.startsWith('/api/entry/') && method === 'GET') {
      const db = getDictDb();
      if (!db) return dictUnavailableResponse();

      const rawId = pathname.slice('/api/entry/'.length);
      const id = parsePositiveId(rawId);
      if (id === null) {
        return json({ error: 'Invalid entry id' }, 400);
      }

      const entry = db.getEntryById(id, userDb);
      if (!entry) {
        return json({ error: 'Entry not found' }, 404);
      }
      return json(entry);
    }

    // GET /api/lookup?lang=&word=
    if (pathname === '/api/lookup' && method === 'GET') {
      const db = getDictDb();
      if (!db) return dictUnavailableResponse();

      const lang = searchParams.get('lang');
      const word = searchParams.get('word') ?? '';
      if (!isLang(lang)) {
        return json({ error: 'Missing or invalid lang (expected ru, en, or zh)' }, 400);
      }
      if (!word.trim()) {
        return json({ error: 'Missing word parameter' }, 400);
      }

      const entry = db.lookupByWord(lang, word, userDb);
      if (!entry) {
        return json({ error: 'Entry not found' }, 404);
      }
      return json(entry);
    }

    // GET /api/browse?lang=&mode=&prefix=&pos=&limit=&offset=
    if (pathname === '/api/browse' && method === 'GET') {
      const db = getDictDb();
      if (!db) return dictUnavailableResponse();

      const lang = searchParams.get('lang') ?? 'en';
      const mode = searchParams.get('mode') ?? 'popular';
      if (!isLang(lang)) {
        return json({ error: `Invalid lang: ${lang}` }, 400);
      }
      if (!isBrowseMode(mode)) {
        return json({ error: `Invalid browse mode: ${mode}` }, 400);
      }

      const prefix = searchParams.get('prefix') ?? undefined;
      const pos = searchParams.get('pos') ?? undefined;
      const limit = parseOptionalInt(searchParams.get('limit'));
      const offset = parseOptionalInt(searchParams.get('offset'));

      return json(
        db.browse({
          lang,
          mode,
          prefix,
          pos,
          limit,
          offset,
        }),
      );
    }

    // GET /api/translate/models
    if (pathname === '/api/translate/models' && method === 'GET') {
      return json(await listOllamaModels());
    }

    // POST /api/translate
    if (pathname === '/api/translate' && method === 'POST') {
      const body = await parseJsonBody(req);
      if (!body) return json({ error: 'Invalid JSON body' }, 400);

      const text = typeof body.text === 'string' ? body.text : '';
      const rawSource = typeof body.sourceLang === 'string' ? body.sourceLang : 'auto';
      const rawTarget = typeof body.targetLang === 'string' ? body.targetLang : '';
      const model = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : undefined;

      if (rawSource !== 'auto' && !isLang(rawSource)) {
        return json({ error: `Invalid sourceLang: ${rawSource}` }, 400);
      }
      if (!isLang(rawTarget)) {
        return json({ error: `Invalid targetLang: ${rawTarget}` }, 400);
      }

      try {
        const result = await translateText(
          {
            text,
            sourceLang: rawSource,
            targetLang: rawTarget,
            model,
          },
          getDictDb(),
          userDb,
        );
        return json(result);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Translation failed';
        return json({ error: message }, 503);
      }
    }

    // GET /api/tts?lang=&text=
    if (pathname === '/api/tts' && method === 'GET') {
      const lang = searchParams.get('lang');
      const text = searchParams.get('text') ?? '';
      if (!isLang(lang)) {
        return json({ error: 'Missing or invalid lang (expected ru, en, or zh)' }, 400);
      }
      if (!text.trim()) {
        return json({ error: 'Missing text parameter' }, 400);
      }

      try {
        const { audio, contentType } = await synthesizeSpeech(lang, text);
        return new Response(Buffer.from(audio), {
          status: 200,
          headers: {
            'Content-Type': contentType,
            'Cache-Control': 'public, max-age=86400',
          },
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'TTS synthesis failed';
        return json({ error: message }, 500);
      }
    }

    // GET /api/bookmarks
    if (pathname === '/api/bookmarks' && method === 'GET') {
      return json({ items: userDb.listBookmarks() });
    }

    // POST /api/bookmarks
    if (pathname === '/api/bookmarks' && method === 'POST') {
      const body = await parseJsonBody(req);
      if (!body) return json({ error: 'Invalid JSON body' }, 400);

      const entryId = typeof body.entryId === 'number' ? body.entryId : NaN;
      if (!Number.isSafeInteger(entryId) || entryId <= 0) {
        return json({ error: 'Invalid entryId' }, 400);
      }
      if (!isLang(typeof body.lang === 'string' ? body.lang : null)) {
        return json({ error: 'Invalid lang' }, 400);
      }
      if (typeof body.headword !== 'string' || !body.headword.trim()) {
        return json({ error: 'Invalid headword' }, 400);
      }

      const saved = userDb.upsertBookmark({
        entryId,
        lang: body.lang as Lang,
        headword: body.headword,
        displayHeadword:
          typeof body.displayHeadword === 'string' && body.displayHeadword
            ? body.displayHeadword
            : body.headword,
        pinyin: typeof body.pinyin === 'string' ? body.pinyin : null,
        previewGloss: typeof body.previewGloss === 'string' ? body.previewGloss : '',
        note: typeof body.note === 'string' ? body.note : '',
      });

      return json(saved, 201);
    }

    // DELETE /api/bookmarks/:entryId
    if (pathname.startsWith('/api/bookmarks/') && method === 'DELETE') {
      const rawId = pathname.slice('/api/bookmarks/'.length);
      const entryId = parsePositiveId(rawId);
      if (entryId === null) {
        return json({ error: 'Invalid entryId' }, 400);
      }
      const deleted = userDb.deleteBookmark(entryId);
      return json({ deleted, entryId });
    }

    // GET /api/history
    if (pathname === '/api/history' && method === 'GET') {
      const limit = parseOptionalInt(searchParams.get('limit')) ?? 50;
      return json({ items: userDb.listHistory(limit) });
    }

    // POST /api/history
    if (pathname === '/api/history' && method === 'POST') {
      const body = await parseJsonBody(req);
      if (!body) return json({ error: 'Invalid JSON body' }, 400);

      const entryId = typeof body.entryId === 'number' ? body.entryId : NaN;
      if (!Number.isSafeInteger(entryId) || entryId <= 0) {
        return json({ error: 'Invalid entryId' }, 400);
      }
      if (!isLang(typeof body.lang === 'string' ? body.lang : null)) {
        return json({ error: 'Invalid lang' }, 400);
      }
      if (typeof body.headword !== 'string' || !body.headword.trim()) {
        return json({ error: 'Invalid headword' }, 400);
      }

      const item = userDb.recordHistory({
        entryId,
        lang: body.lang as Lang,
        headword: body.headword,
        displayHeadword:
          typeof body.displayHeadword === 'string' && body.displayHeadword
            ? body.displayHeadword
            : body.headword,
        pinyin: typeof body.pinyin === 'string' ? body.pinyin : null,
        previewGloss: typeof body.previewGloss === 'string' ? body.previewGloss : '',
      });

      return json(item, 201);
    }

    // DELETE /api/history
    if (pathname === '/api/history' && method === 'DELETE') {
      userDb.clearHistory();
      return json({ cleared: true });
    }

    // GET /api/export/anki
    if (pathname === '/api/export/anki' && method === 'GET') {
      const db = getDictDb();
      if (!db) return dictUnavailableResponse();

      const tsv = userDb.exportAnkiTsv(db);
      return new Response(tsv, {
        status: 200,
        headers: {
          'Content-Type': 'text/tab-separated-values; charset=utf-8',
          'Content-Disposition': 'attachment; filename="trilingual-dictionary-anki.tsv"',
        },
      });
    }

    // POST /api/shutdown — gracefully unload Ollama models, close DBs, and stop server
    if (pathname === '/api/shutdown' && method === 'POST') {
      const unloadedModels = await unloadOllamaModels({ includeAllRunning: true });
      if (config.onShutdown) {
        setTimeout(() => {
          config.onShutdown?.();
        }, 50);
      }
      return json({ ok: true, unloadedModels });
    }

    return json({ error: 'API route not found' }, 404);
  };

  const close = () => {
    dictDb?.close();
    dictDb = null;
    userDb.close();
  };

  return { fetch, close };
}

if (import.meta.main) {
  const port = Number(process.env.PORT ?? 4321);
  const pidFile = resolve(import.meta.dir, '../.dict.pid');

  let shuttingDown = false;
  let server: ReturnType<typeof Bun.serve> | null = null;

  const gracefulExit = async (reason: string, alreadyUnloaded = false) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n[shutdown] Stopping dictionary server (${reason})...`);
    if (!alreadyUnloaded) {
      const unloaded = await unloadOllamaModels({ includeAllRunning: true });
      if (unloaded.length > 0) {
        console.log(`[shutdown] Unloaded Ollama models: ${unloaded.join(', ')}`);
      }
    }
    try {
      server?.stop(true);
    } catch {
      // ignore
    }
    app.close();
    try {
      if (existsSync(pidFile)) unlinkSync(pidFile);
    } catch {
      // ignore
    }
    console.log('[shutdown] All resources freed. Goodbye.');
    process.exit(0);
  };

  const app = createApp({
    onShutdown: () => {
      void gracefulExit('UI/API shutdown', true);
    },
  });

  server = Bun.serve({
    hostname: '127.0.0.1',
    port,
    fetch: app.fetch,
  });

  try {
    writeFileSync(pidFile, `${process.pid}\n`, 'utf-8');
  } catch {
    // ignore pid file write errors
  }

  process.on('SIGINT', () => {
    void gracefulExit('SIGINT');
  });
  process.on('SIGTERM', () => {
    void gracefulExit('SIGTERM');
  });

  console.log(`Trilingual Dictionary server listening at http://127.0.0.1:${server.port}`);
}
