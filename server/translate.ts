import { detectScript } from '../shared/normalize';
import type {
  EntryDetail,
  Lang,
  TranslateModelsResponse,
  TranslateRequest,
  TranslateResponse,
} from '../shared/types';
import type { DictionaryDB } from './db';
import type { UserDB } from './user-db';

const OLLAMA_BASE = process.env.OLLAMA_HOST ?? 'http://127.0.0.1:11434';
const MAX_TRANSLATE_CHARS = 5000;
const MAX_CACHE_ENTRIES = 200;

const LANG_LABEL: Record<Lang, string> = {
  en: 'English',
  ru: 'Russian',
  zh: 'Simplified Chinese (Mainland China, 简体中文)',
};

const PREFERRED_MODEL_ORDER = ['gemma4:e4b', 'gemma4:12b', 'qwen3.5:27b', 'gemma4:31b'];

interface CachedTranslation {
  translation: string;
  transliteration: string | null;
  sourceTransliteration: string | null;
  model: string;
}

const translationCache = new Map<string, CachedTranslation>();
const usedOllamaModels = new Set<string>();

/**
 * Unloads Ollama models from unified memory/VRAM immediately using `keep_alive: 0`.
 * When `includeAllRunning` is true, also queries `/api/ps` and unloads any currently loaded models.
 */
export async function unloadOllamaModels(options: { includeAllRunning?: boolean } = {}): Promise<string[]> {
  const targets = new Set<string>(usedOllamaModels);

  if (options.includeAllRunning) {
    try {
      const ps = await callOllamaJson<{ models?: Array<{ name?: string; model?: string }> }>('/api/ps', {
        timeoutSec: 3,
      });
      for (const m of ps.models ?? []) {
        const name = (m.name ?? m.model ?? '').trim();
        if (name) targets.add(name);
      }
    } catch {
      // Ollama not running; nothing to unload
    }
  }

  const unloaded: string[] = [];
  for (const model of targets) {
    try {
      await callOllamaJson('/api/generate', {
        method: 'POST',
        timeoutSec: 10,
        body: { model, prompt: '', keep_alive: 0 },
      });
      unloaded.push(model);
      usedOllamaModels.delete(model);
    } catch {
      // Ignore individual unload failures during shutdown
    }
  }

  return unloaded;
}

function getCached(key: string): CachedTranslation | null {
  const hit = translationCache.get(key);
  if (!hit) return null;
  translationCache.delete(key);
  translationCache.set(key, hit);
  return hit;
}

function setCached(key: string, value: CachedTranslation): void {
  if (translationCache.has(key)) {
    translationCache.delete(key);
  } else if (translationCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = translationCache.keys().next().value;
    if (oldest !== undefined) translationCache.delete(oldest);
  }
  translationCache.set(key, value);
}

/**
 * Calls localhost Ollama via curl with `--noproxy '*'` so user shell proxy env vars
 * (e.g. Clash/VPN http_proxy) never hijack 127.0.0.1 requests.
 */
async function callOllamaJson<T>(
  path: string,
  options: { method?: 'GET' | 'POST'; body?: unknown; timeoutSec?: number } = {},
): Promise<T> {
  const url = `${OLLAMA_BASE}${path}`;
  const args = [
    'curl',
    '-sS',
    '--noproxy',
    '*',
    '--max-time',
    String(options.timeoutSec ?? 60),
    '-X',
    options.method ?? 'GET',
  ];

  let stdinData: string | undefined;
  if (options.body !== undefined) {
    args.push('-H', 'Content-Type: application/json', '--data-binary', '@-');
    stdinData = JSON.stringify(options.body);
  }
  args.push(url);

  const proc = Bun.spawn(args, {
    stdin: stdinData !== undefined ? new Response(stdinData) : 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  });

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  if (exitCode !== 0) {
    throw new Error(`Ollama request failed (${exitCode}): ${stderr.trim() || 'connection refused'}`);
  }

  return JSON.parse(stdout) as T;
}

export function detectTextLang(text: string): Lang {
  const script = detectScript(text);
  if (script === 'cyrillic') return 'ru';
  if (script === 'hanzi') return 'zh';
  if (script === 'latin') return 'en';

  // Mixed script: count characters per script family
  const cyrCount = (text.match(/[\u0400-\u04FF]/g) ?? []).length;
  const hanCount = (text.match(/[\u3400-\u9FFF\uF900-\uFAFF]/g) ?? []).length;
  const latCount = (text.match(/[a-zA-Z]/g) ?? []).length;
  if (hanCount >= cyrCount && hanCount >= latCount && hanCount > 0) return 'zh';
  if (cyrCount >= latCount && cyrCount > 0) return 'ru';
  return 'en';
}

export async function listOllamaModels(): Promise<TranslateModelsResponse> {
  try {
    const data = await callOllamaJson<{ models?: Array<{ name?: string }> }>('/api/tags', {
      timeoutSec: 3,
    });
    const models = (data.models ?? [])
      .map((m) => m.name?.trim() ?? '')
      .filter((n) => n.length > 0);

    if (models.length === 0) {
      return { available: false, defaultModel: null, models: [] };
    }

    const defaultModel =
      PREFERRED_MODEL_ORDER.find((pref) => models.includes(pref)) ?? models[0] ?? null;

    return { available: true, defaultModel, models };
  } catch {
    return { available: false, defaultModel: null, models: [] };
  }
}

function lookupShortDictionaryEntry(
  text: string,
  lang: Lang,
  dictDb: DictionaryDB | null,
  userDb?: UserDB,
): EntryDetail | null {
  if (!dictDb) return null;
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 48) return null;
  const wordCount = trimmed.split(/\s+/).length;
  if (wordCount > 4) return null;
  return dictDb.lookupByWord(lang, trimmed, userDb);
}

function fallbackFromDictionary(
  entry: EntryDetail | null,
  targetLang: Lang,
): { translation: string; transliteration: string | null } | null {
  if (!entry) return null;
  const links = entry.links[targetLang];
  if (links && links.length > 0) {
    return {
      translation: links[0].dstDisplay,
      transliteration: links[0].dstRoman ?? null,
    };
  }
  if (targetLang === 'en' && entry.senses[0]?.glosses[0]) {
    return {
      translation: entry.senses[0].glosses[0],
      transliteration: null,
    };
  }
  return null;
}

export async function translateText(
  req: TranslateRequest,
  dictDb: DictionaryDB | null,
  userDb?: UserDB,
): Promise<TranslateResponse> {
  const sourceText = req.text.trim().slice(0, MAX_TRANSLATE_CHARS);
  const detectedLang: Lang =
    req.sourceLang === 'auto' ? detectTextLang(sourceText) : req.sourceLang;
  const targetLang = req.targetLang;

  const dictionaryEntry = lookupShortDictionaryEntry(sourceText, detectedLang, dictDb, userDb);

  if (!sourceText) {
    return {
      sourceText: '',
      translation: '',
      transliteration: null,
      sourceTransliteration: null,
      detectedLang,
      targetLang,
      model: req.model ?? '',
      engine: 'identity',
      cached: false,
      dictionaryEntry: null,
    };
  }

  if (detectedLang === targetLang) {
    return {
      sourceText,
      translation: sourceText,
      transliteration: dictionaryEntry?.pinyin ?? null,
      sourceTransliteration: dictionaryEntry?.pinyin ?? null,
      detectedLang,
      targetLang,
      model: req.model ?? 'identity',
      engine: 'identity',
      cached: false,
      dictionaryEntry,
    };
  }

  const modelsInfo = await listOllamaModels();
  const chosenModel =
    (req.model && modelsInfo.models.includes(req.model) ? req.model : modelsInfo.defaultModel) ??
    'gemma4:e4b';

  const cacheKey = `${chosenModel}\0${detectedLang}\0${targetLang}\0${sourceText}`;
  const cached = getCached(cacheKey);
  if (cached) {
    return {
      sourceText,
      translation: cached.translation,
      transliteration: cached.transliteration,
      sourceTransliteration: cached.sourceTransliteration ?? dictionaryEntry?.pinyin ?? null,
      detectedLang,
      targetLang,
      model: cached.model,
      engine: 'ollama',
      cached: true,
      dictionaryEntry,
    };
  }

  if (modelsInfo.available) {
    const translitRule =
      targetLang === 'zh'
        ? 'Include tone-marked Hanyu Pinyin for the translation in "transliteration".'
        : targetLang === 'ru'
          ? 'Include standard Latin transliteration for the Russian translation in "transliteration".'
          : 'Set "transliteration" to null.';

    const sourceTranslitRule =
      detectedLang === 'zh'
        ? 'Include tone-marked Hanyu Pinyin for the source text in "sourceTransliteration".'
        : detectedLang === 'ru'
          ? 'Include standard Latin transliteration for the Russian source text in "sourceTransliteration".'
          : 'Set "sourceTransliteration" to null.';

    const systemPrompt = [
      `You are a precise, natural translator from ${LANG_LABEL[detectedLang]} to ${LANG_LABEL[targetLang]}.`,
      'Translate the user text accurately while preserving tone, formatting, and line breaks.',
      targetLang === 'zh' ? 'Always output Simplified Chinese characters (简体中文), never Traditional.' : '',
      'Output ONLY a valid JSON object with keys: "translation" (string), "transliteration" (string or null), "sourceTransliteration" (string or null).',
      translitRule,
      sourceTranslitRule,
      'Do not add explanations, notes, or markdown fences.',
    ]
      .filter(Boolean)
      .join(' ');

    try {
      usedOllamaModels.add(chosenModel);
      const response = await callOllamaJson<{ message?: { content?: string } }>('/api/chat', {
        method: 'POST',
        timeoutSec: 90,
        body: {
          model: chosenModel,
          stream: false,
          think: false,
          format: 'json',
          keep_alive: '5m',
          options: {
            temperature: 0.1,
          },
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: sourceText },
          ],
        },
      });

      const rawContent = response.message?.content?.trim() ?? '';
      let translation = '';
      let transliteration: string | null = null;
      let sourceTransliteration: string | null = null;

      try {
        const parsed = JSON.parse(rawContent) as {
          translation?: unknown;
          transliteration?: unknown;
          sourceTransliteration?: unknown;
        };
        if (typeof parsed.translation === 'string') {
          translation = parsed.translation.trim();
        }
        if (typeof parsed.transliteration === 'string' && parsed.transliteration.trim()) {
          transliteration = parsed.transliteration.trim();
        }
        if (
          typeof parsed.sourceTransliteration === 'string' &&
          parsed.sourceTransliteration.trim()
        ) {
          sourceTransliteration = parsed.sourceTransliteration.trim();
        }
      } catch {
        translation = rawContent;
      }

      if (translation) {
        const result: CachedTranslation = {
          translation,
          transliteration,
          sourceTransliteration: sourceTransliteration ?? dictionaryEntry?.pinyin ?? null,
          model: chosenModel,
        };
        setCached(cacheKey, result);

        return {
          sourceText,
          translation: result.translation,
          transliteration: result.transliteration,
          sourceTransliteration: result.sourceTransliteration,
          detectedLang,
          targetLang,
          model: chosenModel,
          engine: 'ollama',
          cached: false,
          dictionaryEntry,
        };
      }
    } catch (err) {
      // Fall through to dictionary fallback if Ollama fails
      console.error('[translate] Ollama error:', err instanceof Error ? err.message : err);
    }
  }

  // Fallback to local SQLite dictionary for single words/phrases when Ollama is unavailable
  const fallback = fallbackFromDictionary(dictionaryEntry, targetLang);
  if (fallback) {
    return {
      sourceText,
      translation: fallback.translation,
      transliteration: fallback.transliteration,
      sourceTransliteration: dictionaryEntry?.pinyin ?? null,
      detectedLang,
      targetLang,
      model: 'local-dictionary',
      engine: 'dictionary',
      cached: false,
      dictionaryEntry,
    };
  }

  throw new Error(
    'Local Ollama service is not reachable at http://127.0.0.1:11434. Start Ollama (e.g. `ollama serve`) for full-sentence translation.',
  );
}
