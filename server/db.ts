import { Database } from 'bun:sqlite';
import { normalizeHeadword, normalizePinyinPlain } from '../shared/normalize';
import type {
  BridgePreview,
  BrowseMode,
  BrowseResponse,
  CharBreakdownItem,
  EntryDetail,
  EntrySense,
  EntrySummary,
  InflectionForm,
  Lang,
  SemanticRelations,
  StatsResponse,
  TranslationLink,
} from '../shared/types';
import type { UserDB } from './user-db';

export interface EntrySummaryRow {
  id: number;
  lang: Lang;
  headword: string;
  headword_norm: string;
  display_headword: string;
  alt_script: string | null;
  pos: string;
  pinyin: string | null;
  pinyin_plain: string | null;
  ipa: string | null;
  preview_gloss: string;
  bridge_preview_json: string | null;
  rank_score: number;
}

interface EntryDetailRow extends EntrySummaryRow {
  etymology: string | null;
  senses_json: string;
  forms_json: string | null;
  relations_json: string | null;
  source: string;
}

interface LinkRow {
  dst_lang: Lang;
  dst_word: string;
  dst_display: string;
  dst_roman: string | null;
  sense_hint: string | null;
  confidence: number;
}

export const ENTRY_SUMMARY_COLUMNS = `
  id, lang, headword, headword_norm, display_headword, alt_script,
  pos, pinyin, pinyin_plain, ipa, preview_gloss, bridge_preview_json, rank_score
`;

export function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function mapRowToEntrySummary(row: EntrySummaryRow): EntrySummary {
  return {
    id: row.id,
    lang: row.lang,
    headword: row.headword,
    displayHeadword: row.display_headword,
    altScript: row.alt_script,
    pos: row.pos,
    pinyin: row.pinyin,
    ipa: row.ipa,
    previewGloss: row.preview_gloss,
    rankScore: row.rank_score,
    bridgePreview: safeJsonParse<BridgePreview>(row.bridge_preview_json, {}),
  };
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

const CJK_CHAR_RE = /[\u3400-\u9FFF\uF900-\uFAFF]/;
const LATIN_CHAR_RE = /[a-zA-Z]/;

export class DictionaryDB {
  readonly db: Database;
  private readonly dbPath: string;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
    this.db = new Database(dbPath, { readonly: true });
    this.db.exec('PRAGMA query_only = ON;');
  }

  getStats(): StatsResponse {
    const langRows = this.db
      .query<{ lang: Lang; cnt: number }, []>('SELECT lang, COUNT(*) AS cnt FROM entries GROUP BY lang')
      .all();

    const counts = { ru: 0, en: 0, zh: 0 };
    for (const row of langRows) {
      if (row.lang === 'ru' || row.lang === 'en' || row.lang === 'zh') {
        counts[row.lang] = row.cnt;
      }
    }

    const linkRow = this.db.query<{ cnt: number }, []>('SELECT COUNT(*) AS cnt FROM links').get();
    const metaRow = this.db
      .query<{ value: string }, [string]>('SELECT value FROM meta WHERE key = ?')
      .get('built_at');

    const dbSizeBytes = this.dbPath === ':memory:' ? 0 : Bun.file(this.dbPath).size;

    return {
      entries: {
        total: counts.ru + counts.en + counts.zh,
        ru: counts.ru,
        en: counts.en,
        zh: counts.zh,
      },
      links: linkRow?.cnt ?? 0,
      dbSizeBytes,
      builtAt: metaRow?.value ?? null,
    };
  }

  getEntryById(id: number, userDb?: UserDB): EntryDetail | null {
    const row = this.db
      .query<EntryDetailRow, [number]>(
        `SELECT ${ENTRY_SUMMARY_COLUMNS}, etymology, senses_json, forms_json, relations_json, source
         FROM entries WHERE id = ?`,
      )
      .get(id);

    if (!row) return null;

    const senses = safeJsonParse<EntrySense[]>(row.senses_json, []);
    const forms = safeJsonParse<InflectionForm[]>(row.forms_json, []);
    const relations = safeJsonParse<SemanticRelations>(row.relations_json, {});

    const linkRows = this.db
      .query<LinkRow, [number]>(
        `SELECT dst_lang, dst_word, dst_display, dst_roman, sense_hint, confidence
         FROM links
         WHERE src_entry_id = ?
         ORDER BY confidence DESC, id ASC`,
      )
      .all(id);

    const targetMap = this.resolveLinkTargets(linkRows);

    const links: EntryDetail['links'] = { ru: [], en: [], zh: [] };
    for (const lr of linkRows) {
      const normDst = normalizeHeadword(lr.dst_word);
      const targetEntryId =
        targetMap.get(`${lr.dst_lang}:${normDst}`) ??
        (lr.dst_lang === 'zh' ? targetMap.get(`zh:alt:${lr.dst_word.trim()}`) : undefined) ??
        null;

      links[lr.dst_lang].push({
        dstLang: lr.dst_lang,
        dstWord: lr.dst_word,
        dstDisplay: lr.dst_display,
        dstRoman: lr.dst_roman,
        senseHint: lr.sense_hint,
        confidence: lr.confidence,
        targetEntryId,
      });
    }

    const charBreakdown =
      row.lang === 'zh' && Array.from(row.headword).length > 1
        ? this.buildCharBreakdown(row.headword)
        : [];

    const bookmark = userDb ? userDb.getBookmark(row.id) : null;

    return {
      id: row.id,
      lang: row.lang,
      headword: row.headword,
      displayHeadword: row.display_headword,
      altScript: row.alt_script,
      pos: row.pos,
      pinyin: row.pinyin,
      pinyinPlain: row.pinyin_plain,
      ipa: row.ipa,
      etymology: row.etymology,
      senses,
      forms,
      relations,
      source: row.source,
      rankScore: row.rank_score,
      links,
      charBreakdown,
      bookmarked: Boolean(bookmark),
      bookmarkNote: bookmark ? bookmark.note : null,
    };
  }

  lookupByWord(lang: Lang, word: string, userDb?: UserDB): EntryDetail | null {
    const trimmed = word.trim();
    const norm = normalizeHeadword(trimmed);
    if (!norm) return null;

    let hit = this.db
      .query<{ id: number }, [Lang, string]>(
        `SELECT id FROM entries
         WHERE lang = ? AND headword_norm = ?
         ORDER BY rank_score DESC, id ASC
         LIMIT 1`,
      )
      .get(lang, norm);

    if (!hit && lang === 'zh') {
      hit = this.db
        .query<{ id: number }, [string]>(
          `SELECT id FROM entries
           WHERE lang = 'zh' AND alt_script = ?
           ORDER BY rank_score DESC, id ASC
           LIMIT 1`,
        )
        .get(trimmed);
    }

    if (!hit) return null;
    return this.getEntryById(hit.id, userDb);
  }

  browse(params: {
    lang: Lang;
    mode: BrowseMode;
    prefix?: string;
    pos?: string;
    limit?: number;
    offset?: number;
  }): BrowseResponse {
    const { lang, mode } = params;
    const limit = Math.max(1, Math.min(100, Math.floor(params.limit ?? 40)));
    const offset = Math.max(0, Math.floor(params.offset ?? 0));
    const fetchLimit = limit + 1;

    let rows: EntrySummaryRow[] = [];

    if (mode === 'popular') {
      rows = this.db
        .query<EntrySummaryRow, [Lang, number, number]>(
          `SELECT ${ENTRY_SUMMARY_COLUMNS}
           FROM entries
           WHERE lang = ?
           ORDER BY rank_score DESC, id ASC
           LIMIT ? OFFSET ?`,
        )
        .all(lang, fetchLimit, offset);
    } else if (mode === 'pos') {
      const pos = params.pos?.trim();
      if (pos) {
        rows = this.db
          .query<EntrySummaryRow, [Lang, string, number, number]>(
            `SELECT ${ENTRY_SUMMARY_COLUMNS}
             FROM entries
             WHERE lang = ? AND pos = ?
             ORDER BY rank_score DESC, id ASC
             LIMIT ? OFFSET ?`,
          )
          .all(lang, pos, fetchLimit, offset);
      } else {
        rows = this.db
          .query<EntrySummaryRow, [Lang, number, number]>(
            `SELECT ${ENTRY_SUMMARY_COLUMNS}
             FROM entries
             WHERE lang = ?
             ORDER BY rank_score DESC, id ASC
             LIMIT ? OFFSET ?`,
          )
          .all(lang, fetchLimit, offset);
      }
    } else if (mode === 'alpha') {
      const rawPrefix = params.prefix?.trim() ?? '';
      if (!rawPrefix) {
        rows = this.db
          .query<EntrySummaryRow, [Lang, number, number]>(
            `SELECT ${ENTRY_SUMMARY_COLUMNS}
             FROM entries
             WHERE lang = ?
             ORDER BY rank_score DESC, headword_norm ASC
             LIMIT ? OFFSET ?`,
          )
          .all(lang, fetchLimit, offset);
      } else if (lang === 'zh' && LATIN_CHAR_RE.test(rawPrefix)) {
        const plainPrefix = normalizePinyinPlain(rawPrefix).split(' ')[0] ?? '';
        const likePattern = `${escapeLike(plainPrefix)}%`;
        rows = this.db
          .query<EntrySummaryRow, [string, number, number]>(
            `SELECT ${ENTRY_SUMMARY_COLUMNS}
             FROM entries
             WHERE lang = 'zh' AND pinyin_plain LIKE ? ESCAPE '\\'
             ORDER BY rank_score DESC, headword_norm ASC
             LIMIT ? OFFSET ?`,
          )
          .all(likePattern, fetchLimit, offset);
      } else if (lang === 'zh') {
        const likePattern = `${escapeLike(rawPrefix)}%`;
        rows = this.db
          .query<EntrySummaryRow, [string, number, number]>(
            `SELECT ${ENTRY_SUMMARY_COLUMNS}
             FROM entries
             WHERE lang = 'zh' AND headword LIKE ? ESCAPE '\\'
             ORDER BY rank_score DESC, headword_norm ASC
             LIMIT ? OFFSET ?`,
          )
          .all(likePattern, fetchLimit, offset);
      } else {
        const normPrefix = normalizeHeadword(rawPrefix);
        const likePattern = `${escapeLike(normPrefix)}%`;
        rows = this.db
          .query<EntrySummaryRow, [Lang, string, number, number]>(
            `SELECT ${ENTRY_SUMMARY_COLUMNS}
             FROM entries
             WHERE lang = ? AND headword_norm LIKE ? ESCAPE '\\'
             ORDER BY rank_score DESC, headword_norm ASC
             LIMIT ? OFFSET ?`,
          )
          .all(lang, likePattern, fetchLimit, offset);
      }
    } else if (mode === 'random') {
      const poolSize = 5000;
      rows = this.db
        .query<EntrySummaryRow, [Lang, number, number]>(
          `SELECT * FROM (
             SELECT ${ENTRY_SUMMARY_COLUMNS}
             FROM entries
             WHERE lang = ? AND rank_score > 0
             ORDER BY rank_score DESC
             LIMIT ?
           )
           ORDER BY RANDOM()
           LIMIT ?`,
        )
        .all(lang, poolSize, limit);

      if (rows.length < limit) {
        rows = this.db
          .query<EntrySummaryRow, [Lang, number, number]>(
            `SELECT * FROM (
               SELECT ${ENTRY_SUMMARY_COLUMNS}
               FROM entries
               WHERE lang = ?
               ORDER BY rank_score DESC
               LIMIT ?
             )
             ORDER BY RANDOM()
             LIMIT ?`,
          )
          .all(lang, poolSize, limit);
      }
    }

    const hasMore = mode === 'random' ? false : rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;

    return {
      lang,
      mode,
      ...(params.prefix !== undefined ? { prefix: params.prefix } : {}),
      ...(params.pos !== undefined ? { pos: params.pos } : {}),
      results: sliced.map(mapRowToEntrySummary),
      hasMore,
    };
  }

  private resolveLinkTargets(linkRows: LinkRow[]): Map<string, number> {
    const result = new Map<string, number>();
    if (linkRows.length === 0) return result;

    const byLang: Record<Lang, Set<string>> = {
      ru: new Set(),
      en: new Set(),
      zh: new Set(),
    };
    const zhRaw = new Set<string>();

    for (const lr of linkRows) {
      const norm = normalizeHeadword(lr.dst_word);
      if (norm) byLang[lr.dst_lang].add(norm);
      if (lr.dst_lang === 'zh') {
        const trimmed = lr.dst_word.trim();
        if (trimmed) zhRaw.add(trimmed);
      }
    }

    const CHUNK = 400;
    for (const lang of ['ru', 'en', 'zh'] as const) {
      const words = Array.from(byLang[lang]);
      for (let i = 0; i < words.length; i += CHUNK) {
        const batch = words.slice(i, i + CHUNK);
        const placeholders = batch.map(() => '?').join(', ');
        const matched = this.db
          .query<{ id: number; headword_norm: string }, (string | Lang)[]>(
            `SELECT id, headword_norm
             FROM entries
             WHERE lang = ? AND headword_norm IN (${placeholders})
             ORDER BY rank_score DESC, id ASC`,
          )
          .all(lang, ...batch);

        for (const m of matched) {
          const key = `${lang}:${m.headword_norm}`;
          if (!result.has(key)) {
            result.set(key, m.id);
          }
        }
      }
    }

    const unresolvedZh = Array.from(zhRaw).filter((w) => !result.has(`zh:${normalizeHeadword(w)}`));
    for (let i = 0; i < unresolvedZh.length; i += CHUNK) {
      const batch = unresolvedZh.slice(i, i + CHUNK);
      const placeholders = batch.map(() => '?').join(', ');
      const matched = this.db
        .query<{ id: number; alt_script: string }, string[]>(
          `SELECT id, alt_script
           FROM entries
           WHERE lang = 'zh' AND alt_script IN (${placeholders})
           ORDER BY rank_score DESC, id ASC`,
        )
        .all(...batch);

      for (const m of matched) {
        const key = `zh:alt:${m.alt_script}`;
        if (!result.has(key)) {
          result.set(key, m.id);
        }
      }
    }

    return result;
  }

  private buildCharBreakdown(headword: string): CharBreakdownItem[] {
    const chars: string[] = [];
    const seen = new Set<string>();
    for (const ch of headword) {
      if (CJK_CHAR_RE.test(ch) && !seen.has(ch)) {
        seen.add(ch);
        chars.push(ch);
        if (chars.length >= 12) break;
      }
    }

    if (chars.length === 0) return [];

    const placeholders = chars.map(() => '?').join(', ');
    const rows = this.db
      .query<
        { id: number; headword: string; pinyin: string | null; preview_gloss: string },
        string[]
      >(
        `SELECT id, headword, pinyin, preview_gloss
         FROM entries
         WHERE lang = 'zh' AND headword_norm IN (${placeholders})
         ORDER BY rank_score DESC, id ASC`,
      )
      .all(...chars);

    const bestByChar = new Map<
      string,
      { id: number; pinyin: string | null; preview_gloss: string }
    >();
    for (const r of rows) {
      if (!bestByChar.has(r.headword)) {
        bestByChar.set(r.headword, {
          id: r.id,
          pinyin: r.pinyin,
          preview_gloss: r.preview_gloss,
        });
      }
    }

    return chars.map((char) => {
      const match = bestByChar.get(char);
      return {
        char,
        pinyin: match?.pinyin ?? null,
        gloss: match?.preview_gloss || null,
        entryId: match?.id ?? null,
      };
    });
  }

  close(): void {
    this.db.close();
  }
}
