import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { BookmarkItem, HistoryItem, Lang } from '../shared/types';
import type { DictionaryDB } from './db';

export interface BookmarkInput {
  entryId: number;
  lang: Lang;
  headword: string;
  displayHeadword: string;
  pinyin?: string | null;
  previewGloss: string;
  note?: string;
}

export interface HistoryInput {
  entryId: number;
  lang: Lang;
  headword: string;
  displayHeadword: string;
  pinyin?: string | null;
  previewGloss: string;
}

interface BookmarkRow {
  entry_id: number;
  lang: Lang;
  headword: string;
  display_headword: string;
  pinyin: string | null;
  preview_gloss: string;
  note: string;
  created_at: string;
}

interface HistoryRow {
  id: number;
  entry_id: number;
  lang: Lang;
  headword: string;
  display_headword: string;
  pinyin: string | null;
  preview_gloss: string;
  visited_at: string;
}

const MAX_HISTORY_ROWS = 200;

function sanitizeTsvCell(value: string | null | undefined): string {
  if (!value) return '';
  return value.replace(/[\t\r\n]+/g, ' ').trim();
}

function mapBookmarkRow(row: BookmarkRow): BookmarkItem {
  return {
    entryId: row.entry_id,
    lang: row.lang,
    headword: row.headword,
    displayHeadword: row.display_headword,
    pinyin: row.pinyin,
    previewGloss: row.preview_gloss,
    note: row.note,
    createdAt: row.created_at,
  };
}

function mapHistoryRow(row: HistoryRow): HistoryItem {
  return {
    id: row.id,
    entryId: row.entry_id,
    lang: row.lang,
    headword: row.headword,
    displayHeadword: row.display_headword,
    pinyin: row.pinyin,
    previewGloss: row.preview_gloss,
    visitedAt: row.visited_at,
  };
}

export class UserDB {
  private readonly db: Database;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new Database(dbPath, { create: true });
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS bookmarks (
        entry_id INTEGER PRIMARY KEY,
        lang TEXT NOT NULL CHECK(lang IN ('ru', 'en', 'zh')),
        headword TEXT NOT NULL,
        display_headword TEXT NOT NULL,
        pinyin TEXT,
        preview_gloss TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        entry_id INTEGER NOT NULL UNIQUE,
        lang TEXT NOT NULL CHECK(lang IN ('ru', 'en', 'zh')),
        headword TEXT NOT NULL,
        display_headword TEXT NOT NULL,
        pinyin TEXT,
        preview_gloss TEXT NOT NULL DEFAULT '',
        visited_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_bookmarks_created_at ON bookmarks(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_history_visited_at ON history(visited_at DESC);
    `);
  }

  listBookmarks(): BookmarkItem[] {
    const rows = this.db
      .query<BookmarkRow, []>(
        'SELECT entry_id, lang, headword, display_headword, pinyin, preview_gloss, note, created_at FROM bookmarks ORDER BY created_at DESC, entry_id DESC',
      )
      .all();
    return rows.map(mapBookmarkRow);
  }

  getBookmark(entryId: number): BookmarkItem | null {
    const row = this.db
      .query<BookmarkRow, [number]>(
        'SELECT entry_id, lang, headword, display_headword, pinyin, preview_gloss, note, created_at FROM bookmarks WHERE entry_id = ?',
      )
      .get(entryId);
    return row ? mapBookmarkRow(row) : null;
  }

  upsertBookmark(item: BookmarkInput): BookmarkItem {
    const now = new Date().toISOString();
    const note = item.note ?? '';
    const pinyin = item.pinyin ?? null;

    this.db
      .query(
        `INSERT INTO bookmarks (entry_id, lang, headword, display_headword, pinyin, preview_gloss, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(entry_id) DO UPDATE SET
           lang = excluded.lang,
           headword = excluded.headword,
           display_headword = excluded.display_headword,
           pinyin = excluded.pinyin,
           preview_gloss = excluded.preview_gloss,
           note = excluded.note,
           created_at = excluded.created_at`,
      )
      .run(
        item.entryId,
        item.lang,
        item.headword,
        item.displayHeadword,
        pinyin,
        item.previewGloss,
        note,
        now,
      );

    return {
      entryId: item.entryId,
      lang: item.lang,
      headword: item.headword,
      displayHeadword: item.displayHeadword,
      pinyin,
      previewGloss: item.previewGloss,
      note,
      createdAt: now,
    };
  }

  deleteBookmark(entryId: number): boolean {
    const result = this.db.query('DELETE FROM bookmarks WHERE entry_id = ?').run(entryId);
    return result.changes > 0;
  }

  listHistory(limit = 50): HistoryItem[] {
    const safeLimit = Math.max(1, Math.min(MAX_HISTORY_ROWS, Math.floor(limit)));
    const rows = this.db
      .query<HistoryRow, [number]>(
        'SELECT id, entry_id, lang, headword, display_headword, pinyin, preview_gloss, visited_at FROM history ORDER BY visited_at DESC, id DESC LIMIT ?',
      )
      .all(safeLimit);
    return rows.map(mapHistoryRow);
  }

  recordHistory(item: HistoryInput): HistoryItem {
    const now = new Date().toISOString();
    const pinyin = item.pinyin ?? null;

    this.db
      .query(
        `INSERT OR REPLACE INTO history (entry_id, lang, headword, display_headword, pinyin, preview_gloss, visited_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(item.entryId, item.lang, item.headword, item.displayHeadword, pinyin, item.previewGloss, now);

    this.db
      .query(
        `DELETE FROM history
         WHERE id NOT IN (
           SELECT id FROM history ORDER BY visited_at DESC, id DESC LIMIT ?
         )`,
      )
      .run(MAX_HISTORY_ROWS);

    const row = this.db
      .query<HistoryRow, [number]>(
        'SELECT id, entry_id, lang, headword, display_headword, pinyin, preview_gloss, visited_at FROM history WHERE entry_id = ?',
      )
      .get(item.entryId);

    if (!row) {
      throw new Error(`Failed to read back history entry ${item.entryId}`);
    }
    return mapHistoryRow(row);
  }

  clearHistory(): void {
    this.db.exec('DELETE FROM history;');
  }

  exportAnkiTsv(dictDb: DictionaryDB): string {
    const bookmarks = this.listBookmarks();
    const lines: string[] = [
      '#separator:tab',
      '#html:false',
      'Headword\tReading/IPA\tLanguage\tEnglish\tRussian\tChinese\tExample\tNote',
    ];

    for (const bm of bookmarks) {
      const detail = dictDb.getEntryById(bm.entryId);
      const headword = detail?.displayHeadword ?? bm.displayHeadword;
      const readingParts: string[] = [];
      if (detail?.pinyin ?? bm.pinyin) readingParts.push((detail?.pinyin ?? bm.pinyin) as string);
      if (detail?.ipa) readingParts.push(detail.ipa);
      const reading = readingParts.join(' / ');

      const enText =
        bm.lang === 'en'
          ? detail?.senses
              .flatMap((s) => s.glosses)
              .slice(0, 4)
              .join('; ') || bm.previewGloss
          : detail?.links.en
              .slice(0, 5)
              .map((l) => l.dstDisplay)
              .join(', ') || bm.previewGloss;

      const ruText =
        bm.lang === 'ru'
          ? headword
          : detail?.links.ru
              .slice(0, 5)
              .map((l) => l.dstDisplay)
              .join(', ') ?? '';

      const zhText =
        bm.lang === 'zh'
          ? headword
          : detail?.links.zh
              .slice(0, 5)
              .map((l) => (l.dstRoman ? `${l.dstDisplay} (${l.dstRoman})` : l.dstDisplay))
              .join(', ') ?? '';

      let example = '';
      if (detail) {
        for (const sense of detail.senses) {
          const ex = sense.examples?.[0];
          if (ex) {
            example = ex.translation ? `${ex.text} — ${ex.translation}` : ex.text;
            break;
          }
        }
      }

      const cells = [
        headword,
        reading,
        bm.lang,
        enText,
        ruText,
        zhText,
        example,
        bm.note,
      ].map(sanitizeTsvCell);

      lines.push(cells.join('\t'));
    }

    return `${lines.join('\n')}\n`;
  }

  close(): void {
    this.db.close();
  }
}
