import type { Database } from 'bun:sqlite';
import { detectScript, normalizeHeadword, normalizePinyinPlain } from '../shared/normalize';
import type { Lang, SearchResponse } from '../shared/types';
import { ENTRY_SUMMARY_COLUMNS, type EntrySummaryRow, mapRowToEntrySummary } from './db';

export interface SearchParams {
  q: string;
  lang?: Lang | 'all';
  pos?: string;
  limit?: number;
  offset?: number;
}

interface ScoredCandidate {
  row: EntrySummaryRow;
  score: number;
}

interface FtsEntryRow extends EntrySummaryRow {
  bm25_score: number;
}

function nextPrefixBound(prefix: string): string | null {
  if (!prefix) return null;
  const lastCode = prefix.charCodeAt(prefix.length - 1);
  if (lastCode >= 0xffff) return null;
  return prefix.slice(0, -1) + String.fromCharCode(lastCode + 1);
}

function tokenizeForFts(input: string): string[] {
  const matches = input.match(/[\p{L}\p{N}]+/gu);
  if (!matches) return [];
  return matches.filter((t) => t.length > 0).slice(0, 12);
}

function buildFtsMatchQuery(tokens: string[], addPrefixOnLast = true): string | null {
  if (tokens.length === 0) return null;
  return tokens
    .map((tok, idx) => {
      const escaped = tok.replace(/"/g, '""');
      const isLast = idx === tokens.length - 1;
      return isLast && addPrefixOnLast ? `"${escaped}"*` : `"${escaped}"`;
    })
    .join(' ');
}

function isExactPinyinMatch(
  storedPinyinPlain: string | null,
  queryPinyinPlain: string,
  queryCompact: string,
): boolean {
  if (!storedPinyinPlain || !queryCompact) return false;
  if (storedPinyinPlain === queryPinyinPlain || storedPinyinPlain === queryCompact) {
    return true;
  }
  const parts = storedPinyinPlain.split(' ');
  const storedCompact = parts[parts.length - 1];
  if (storedCompact === queryCompact) {
    return true;
  }
  return false;
}

export function searchDictionary(db: Database, params: SearchParams): SearchResponse {
  const rawQuery = params.q ?? '';
  const trimmed = rawQuery.trim();
  const detectedScript = detectScript(trimmed);

  if (!trimmed) {
    return {
      query: rawQuery,
      detectedScript,
      total: 0,
      results: [],
    };
  }

  const limit = Math.max(1, Math.min(100, Math.floor(params.limit ?? 40)));
  const offset = Math.max(0, Math.floor(params.offset ?? 0));
  const poolLimit = Math.min(300, Math.max(limit + offset + 40, 100));

  const langFilter: Lang | null =
    params.lang && params.lang !== 'all' ? params.lang : null;
  const posFilter: string | null = params.pos?.trim() || null;

  const filterClauses: string[] = [];
  const filterArgs: string[] = [];
  if (langFilter) {
    filterClauses.push('lang = ?');
    filterArgs.push(langFilter);
  }
  if (posFilter) {
    filterClauses.push('pos = ?');
    filterArgs.push(posFilter);
  }
  const filterSql = filterClauses.length > 0 ? ` AND ${filterClauses.join(' AND ')}` : '';

  const ftsFilterClauses: string[] = [];
  if (langFilter) ftsFilterClauses.push('e.lang = ?');
  if (posFilter) ftsFilterClauses.push('e.pos = ?');
  const ftsFilterSql = ftsFilterClauses.length > 0 ? ` AND ${ftsFilterClauses.join(' AND ')}` : '';

  const normQ = normalizeHeadword(trimmed);
  const pinyinQ = normalizePinyinPlain(trimmed);
  const pinyinParts = pinyinQ ? pinyinQ.split(' ') : [];
  const pinyinCompact = pinyinParts.length > 0 ? pinyinParts[pinyinParts.length - 1] : '';

  const candidates = new Map<number, ScoredCandidate>();
  const addCandidate = (row: EntrySummaryRow, score: number) => {
    const existing = candidates.get(row.id);
    if (!existing || score > existing.score) {
      candidates.set(row.id, { row, score });
    }
  };

  // Tier 1: Exact matches (+1000 boost)
  if (normQ) {
    const exactHeadwordRows = db
      .query<EntrySummaryRow, (string | number)[]>(
        `SELECT ${ENTRY_SUMMARY_COLUMNS}
         FROM entries
         WHERE headword_norm = ?${filterSql}
         ORDER BY rank_score DESC, id ASC
         LIMIT ?`,
      )
      .all(normQ, ...filterArgs, poolLimit);

    for (const row of exactHeadwordRows) {
      addCandidate(row, 1000 + row.rank_score);
    }
  }

  const exactAltRows = db
    .query<EntrySummaryRow, (string | number)[]>(
      `SELECT ${ENTRY_SUMMARY_COLUMNS}
       FROM entries
       WHERE alt_script = ?${filterSql}
       ORDER BY rank_score DESC, id ASC
       LIMIT ?`,
    )
    .all(trimmed, ...filterArgs, poolLimit);

  for (const row of exactAltRows) {
    addCandidate(row, 1000 + row.rank_score);
  }

  if ((detectedScript === 'latin' || detectedScript === 'mixed') && pinyinCompact) {
    const pinyinValues = pinyinQ === pinyinCompact ? [pinyinCompact] : [pinyinQ, pinyinCompact];
    const placeholders = pinyinValues.map(() => '?').join(', ');
    const exactPinyinRows = db
      .query<EntrySummaryRow, (string | number)[]>(
        `SELECT ${ENTRY_SUMMARY_COLUMNS}
         FROM entries
         WHERE pinyin_plain IN (${placeholders})${filterSql}
         ORDER BY rank_score DESC, id ASC
         LIMIT ?`,
      )
      .all(...pinyinValues, ...filterArgs, poolLimit);

    for (const row of exactPinyinRows) {
      addCandidate(row, 1000 + row.rank_score);
    }

    // Also find multi-syllable pinyin exact matches stored as "zi dian zidian" via FTS5 pinyin_plain
    const escapedCompact = pinyinCompact.replace(/"/g, '""');
    try {
      const ftsPinyinExact = db
        .query<EntrySummaryRow, (string | number)[]>(
          `SELECT e.id, e.lang, e.headword, e.headword_norm, e.display_headword, e.alt_script,
                  e.pos, e.pinyin, e.pinyin_plain, e.ipa, e.preview_gloss, e.bridge_preview_json, e.rank_score
           FROM entries_fts
           JOIN entries e ON e.id = entries_fts.rowid
           WHERE entries_fts MATCH ?${ftsFilterSql}
           ORDER BY e.rank_score DESC, e.id ASC
           LIMIT ?`,
        )
        .all(`pinyin_plain : "${escapedCompact}"`, ...filterArgs, poolLimit);

      for (const row of ftsPinyinExact) {
        if (isExactPinyinMatch(row.pinyin_plain, pinyinQ, pinyinCompact)) {
          addCandidate(row, 1000 + row.rank_score);
        }
      }
    } catch {
      // Ignore malformed FTS query edge cases
    }
  }

  // Tier 2: Prefix matches (+200 boost)
  if (normQ) {
    const upper = nextPrefixBound(normQ);
    const prefixRows = upper
      ? db
          .query<EntrySummaryRow, (string | number)[]>(
            `SELECT ${ENTRY_SUMMARY_COLUMNS}
             FROM entries
             WHERE headword_norm >= ? AND headword_norm < ?${filterSql}
             ORDER BY rank_score DESC, id ASC
             LIMIT ?`,
          )
          .all(normQ, upper, ...filterArgs, poolLimit)
      : db
          .query<EntrySummaryRow, (string | number)[]>(
            `SELECT ${ENTRY_SUMMARY_COLUMNS}
             FROM entries
             WHERE headword_norm LIKE ? ESCAPE '\\'${filterSql}
             ORDER BY rank_score DESC, id ASC
             LIMIT ?`,
          )
          .all(`${normQ.replace(/[\\%_]/g, (c) => `\\${c}`)}%`, ...filterArgs, poolLimit);

    for (const row of prefixRows) {
      addCandidate(row, 200 + row.rank_score);
    }
  }

  if (detectedScript === 'latin' && pinyinCompact.length >= 2) {
    const upperPinyin = nextPrefixBound(pinyinCompact);
    if (upperPinyin) {
      const pinyinPrefixRows = db
        .query<EntrySummaryRow, (string | number)[]>(
          `SELECT ${ENTRY_SUMMARY_COLUMNS}
           FROM entries
           WHERE pinyin_plain >= ? AND pinyin_plain < ?${filterSql}
           ORDER BY rank_score DESC, id ASC
           LIMIT ?`,
        )
        .all(pinyinCompact, upperPinyin, ...filterArgs, poolLimit);

      for (const row of pinyinPrefixRows) {
        addCandidate(row, 200 + row.rank_score);
      }
    }
  }

  // Tier 3: FTS5 matches across headword, alt_script, pinyin_plain, gloss_text, bridge_text
  const ftsQueries = new Set<string>();
  const normTokens = tokenizeForFts(normQ);
  const primaryFts = buildFtsMatchQuery(normTokens, true);
  if (primaryFts) ftsQueries.add(primaryFts);

  if (detectedScript === 'latin' && pinyinCompact && pinyinCompact !== normQ) {
    const pinyinTokens = tokenizeForFts(pinyinCompact);
    const pinyinFts = buildFtsMatchQuery(pinyinTokens, true);
    if (pinyinFts) ftsQueries.add(pinyinFts);
  }

  for (const ftsQuery of ftsQueries) {
    try {
      const ftsRows = db
        .query<FtsEntryRow, (string | number)[]>(
          `SELECT e.id, e.lang, e.headword, e.headword_norm, e.display_headword, e.alt_script,
                  e.pos, e.pinyin, e.pinyin_plain, e.ipa, e.preview_gloss, e.bridge_preview_json, e.rank_score,
                  bm25(entries_fts, 10.0, 8.0, 6.0, 2.0, 3.0) AS bm25_score
           FROM entries_fts
           JOIN entries e ON e.id = entries_fts.rowid
           WHERE entries_fts MATCH ?${ftsFilterSql}
           ORDER BY bm25_score ASC, e.rank_score DESC, e.id ASC
           LIMIT ?`,
        )
        .all(ftsQuery, ...filterArgs, poolLimit);

      for (const row of ftsRows) {
        const bm25Boost = Math.min(150, Math.max(0, -row.bm25_score * 5));
        addCandidate(row, bm25Boost + row.rank_score);
      }
    } catch {
      // Ignore malformed FTS query edge cases
    }
  }

  const sorted = Array.from(candidates.values()).sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.row.rank_score !== a.row.rank_score) return b.row.rank_score - a.row.rank_score;
    return a.row.id - b.row.id;
  });

  const paged = sorted.slice(offset, offset + limit).map((c) => mapRowToEntrySummary(c.row));

  return {
    query: rawQuery,
    detectedScript,
    total: sorted.length,
    results: paged,
  };
}
