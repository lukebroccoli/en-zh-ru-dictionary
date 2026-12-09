import { Database } from 'bun:sqlite';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  normalizeHeadword,
  normalizePinyinPlain,
  normalizePos,
  numberedPinyinToMarked,
  stripRussianStress,
} from '../shared/normalize';
import type {
  BridgePreview,
  EntrySense,
  ExampleSentence,
  InflectionForm,
  Lang,
  SemanticRelations,
} from '../shared/types';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');
const DEFAULT_RAW_DIR = resolve(ROOT_DIR, 'data/raw');
const DEFAULT_OUT_PATH = resolve(ROOT_DIR, 'data/dictionary.sqlite');
const SCHEMA_PATH = resolve(ROOT_DIR, 'shared/schema.sql');

const BATCH_SIZE = 10_000;
const MAX_SENSES = 12;
const MAX_EXAMPLES_PER_SENSE = 4;
const MAX_FORMS = 36;
const MAX_RELATIONS_PER_KIND = 12;
const MAX_LINKS_PER_LANG = 24;
const MAX_ETYMOLOGY_LEN = 1200;
const MAX_PREVIEW_GLOSS_LEN = 160;
const MAX_BRIDGE_PER_SENSE_SIDE = 6;

const SKIP_FORM_TAGS = new Set([
  'table-tags',
  'inflection-template',
  'class',
  'canonical',
  'romanization',
  'error-unknown-tag',
]);

const ZH_LANG_CODES = new Set(['zh', 'cmn', 'zh-cn', 'zh-tw', 'zh-hans', 'zh-hant']);

export interface BuildOptions {
  rawDir?: string;
  outPath?: string;
  limit?: number;
  quiet?: boolean;
}

export interface BuildStats {
  entriesTotal: number;
  entriesRu: number;
  entriesEn: number;
  entriesZh: number;
  linksTotal: number;
  cedictCount: number;
  elapsedMs: number;
}

interface CedictEntry {
  traditional: string;
  simplified: string;
  pinyinMarked: string;
  pinyinPlain: string;
  glosses: string[];
}

interface KaikkiExample {
  text?: string;
  roman?: string;
  translation?: string;
  english?: string;
  literal_meaning?: string;
}

interface KaikkiSense {
  glosses?: string[];
  raw_glosses?: string[];
  tags?: string[];
  form_of?: unknown[];
  inflection_of?: unknown[];
  alt_of?: unknown[];
  examples?: KaikkiExample[];
}

interface KaikkiSound {
  ipa?: string;
  zh_pron?: string;
  roman?: string;
  tags?: string[];
}

interface KaikkiForm {
  form?: string;
  tags?: string[];
  roman?: string;
}

interface KaikkiTranslation {
  word?: string;
  lang_code?: string;
  code?: string;
  roman?: string;
  sense?: string;
  tags?: string[];
}

interface KaikkiEntry {
  word?: string;
  lang_code?: string;
  pos?: string;
  etymology_text?: string;
  sounds?: KaikkiSound[];
  forms?: KaikkiForm[];
  senses?: KaikkiSense[];
  synonyms?: Array<{ word?: string } | string>;
  antonyms?: Array<{ word?: string } | string>;
  derived?: Array<{ word?: string } | string>;
  related?: Array<{ word?: string } | string>;
  translations?: KaikkiTranslation[];
}

function truncateText(text: string, maxLen: number): string {
  const clean = text.trim().replace(/\s+/g, ' ');
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

async function streamGzipLines(
  filePath: string,
  onLine: (line: string) => void,
  limit?: number
): Promise<number> {
  if (!existsSync(filePath)) {
    throw new Error(`Missing raw data file: ${filePath}. Run "bun run download" first.`);
  }

  const proc = Bun.spawn(['gzip', '-dc', filePath], {
    stdout: 'pipe',
    stderr: 'pipe',
  });

  const reader = proc.stdout.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let lineCount = 0;
  let stoppedEarly = false;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      let nlIdx = buffer.indexOf('\n');
      while (nlIdx !== -1) {
        let line = buffer.slice(0, nlIdx);
        if (line.endsWith('\r')) line = line.slice(0, -1);
        buffer = buffer.slice(nlIdx + 1);

        if (line.length > 0) {
          onLine(line);
          lineCount++;
          if (limit !== undefined && lineCount >= limit) {
            stoppedEarly = true;
            break;
          }
        }
        nlIdx = buffer.indexOf('\n');
      }

      if (stoppedEarly) break;
    }

    if (!stoppedEarly) {
      buffer += decoder.decode();
      const tail = buffer.replace(/\r$/, '');
      if (tail.length > 0) {
        onLine(tail);
        lineCount++;
      }
    }
  } finally {
    if (stoppedEarly) {
      try {
        await reader.cancel();
      } catch {
        // ignore cancel errors
      }
      try {
        proc.kill();
      } catch {
        // ignore kill errors
      }
    } else {
      reader.releaseLock();
    }
  }

  const exitCode = await proc.exited;
  if (!stoppedEarly && exitCode !== 0) {
    const errText = await new Response(proc.stderr).text();
    throw new Error(`gzip -dc failed on ${filePath} (exit ${exitCode}): ${errText.trim()}`);
  }

  return lineCount;
}

function isFormOfSense(sense: KaikkiSense): boolean {
  if (Array.isArray(sense.form_of) && sense.form_of.length > 0) return true;
  if (Array.isArray(sense.inflection_of) && sense.inflection_of.length > 0) return true;
  if (
    Array.isArray(sense.tags) &&
    sense.tags.some((t) => t === 'form-of' || t === 'inflection-of')
  ) {
    return true;
  }
  return false;
}

function isPureFormOfStub(senses: KaikkiSense[] | undefined): boolean {
  if (!Array.isArray(senses) || senses.length === 0) return true;
  let hasRealSense = false;
  for (const s of senses) {
    const glosses = s.glosses ?? s.raw_glosses;
    if (!Array.isArray(glosses) || glosses.length === 0) continue;
    if (!isFormOfSense(s)) {
      hasRealSense = true;
      break;
    }
  }
  return !hasRealSense;
}

function extractSenses(rawSenses: KaikkiSense[] | undefined): EntrySense[] {
  if (!Array.isArray(rawSenses) || rawSenses.length === 0) return [];
  const out: EntrySense[] = [];

  for (const s of rawSenses) {
    if (out.length >= MAX_SENSES) break;
    const rawGlosses = Array.isArray(s.glosses) && s.glosses.length > 0 ? s.glosses : s.raw_glosses;
    if (!Array.isArray(rawGlosses) || rawGlosses.length === 0) continue;

    const seenGlosses = new Set<string>();
    const glosses: string[] = [];
    for (const g of rawGlosses) {
      if (typeof g !== 'string') continue;
      const trimmed = g.trim();
      if (!trimmed || seenGlosses.has(trimmed)) continue;
      seenGlosses.add(trimmed);
      glosses.push(trimmed);
      if (glosses.length >= 6) break;
    }
    if (glosses.length === 0) continue;

    const sense: EntrySense = { glosses };

    if (Array.isArray(s.tags) && s.tags.length > 0) {
      const tags = s.tags
        .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        .map((t) => t.trim())
        .slice(0, 8);
      if (tags.length > 0) sense.tags = tags;
    }

    if (Array.isArray(s.examples) && s.examples.length > 0) {
      const examples: ExampleSentence[] = [];
      for (const ex of s.examples) {
        if (examples.length >= MAX_EXAMPLES_PER_SENSE) break;
        const text = typeof ex.text === 'string' ? ex.text.trim() : '';
        if (!text) continue;
        const item: ExampleSentence = { text };
        const roman = typeof ex.roman === 'string' ? ex.roman.trim() : '';
        const translation =
          typeof ex.translation === 'string' && ex.translation.trim()
            ? ex.translation.trim()
            : typeof ex.english === 'string' && ex.english.trim()
              ? ex.english.trim()
              : '';
        const literal =
          typeof ex.literal_meaning === 'string' ? ex.literal_meaning.trim() : '';

        if (roman) item.roman = roman;
        if (translation) item.translation = translation;
        if (literal) item.literal = literal;
        examples.push(item);
      }
      if (examples.length > 0) sense.examples = examples;
    }

    out.push(sense);
  }

  return out;
}

function extractIpa(sounds: KaikkiSound[] | undefined): string | null {
  if (!Array.isArray(sounds)) return null;
  for (const s of sounds) {
    if (typeof s.ipa === 'string' && s.ipa.trim().length > 0) {
      return s.ipa.trim();
    }
  }
  return null;
}

function extractEtymology(text: string | undefined): string | null {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!trimmed) return null;
  return truncateText(trimmed, MAX_ETYMOLOGY_LEN);
}

function extractRelationList(
  items: Array<{ word?: string } | string> | undefined
): string[] | undefined {
  if (!Array.isArray(items) || items.length === 0) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const rawWord = typeof item === 'string' ? item : item?.word;
    if (typeof rawWord !== 'string') continue;
    const word = rawWord.trim();
    if (!word || seen.has(word)) continue;
    seen.add(word);
    out.push(word);
    if (out.length >= MAX_RELATIONS_PER_KIND) break;
  }
  return out.length > 0 ? out : undefined;
}

function extractRelations(raw: KaikkiEntry): SemanticRelations | null {
  const synonyms = extractRelationList(raw.synonyms);
  const antonyms = extractRelationList(raw.antonyms);
  const derived = extractRelationList(raw.derived);
  const related = extractRelationList(raw.related);

  if (!synonyms && !antonyms && !derived && !related) return null;
  const rel: SemanticRelations = {};
  if (synonyms) rel.synonyms = synonyms;
  if (antonyms) rel.antonyms = antonyms;
  if (derived) rel.derived = derived;
  if (related) rel.related = related;
  return rel;
}

function extractCanonicalRussianForm(raw: KaikkiEntry, fallback: string): string {
  if (Array.isArray(raw.forms)) {
    for (const f of raw.forms) {
      if (
        typeof f.form === 'string' &&
        f.form.trim().length > 0 &&
        Array.isArray(f.tags) &&
        f.tags.includes('canonical')
      ) {
        return f.form.trim();
      }
    }
  }
  return fallback;
}

function extractForms(rawForms: KaikkiForm[] | undefined): InflectionForm[] | null {
  if (!Array.isArray(rawForms) || rawForms.length === 0) return null;
  const seen = new Set<string>();
  const out: InflectionForm[] = [];

  for (const f of rawForms) {
    if (out.length >= MAX_FORMS) break;
    const form = typeof f.form === 'string' ? f.form.trim() : '';
    if (!form || form === '-' || form === '—') continue;
    if (!Array.isArray(f.tags) || f.tags.length === 0) continue;

    if (f.tags.some((t) => SKIP_FORM_TAGS.has(t))) continue;

    const tags = f.tags
      .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
      .map((t) => t.trim());
    if (tags.length === 0) continue;

    const key = `${form}|${tags.join(',')}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const item: InflectionForm = { form, tags };
    if (typeof f.roman === 'string' && f.roman.trim().length > 0) {
      item.roman = f.roman.trim();
    }
    out.push(item);
  }

  return out.length > 0 ? out : null;
}

function cleanMandarinPinyin(raw: string): string {
  return raw.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
}

function extractMandarinPinyin(sounds: KaikkiSound[] | undefined): string | null {
  if (!Array.isArray(sounds)) return null;

  let fallbackPinyin: string | null = null;
  for (const s of sounds) {
    const tags = Array.isArray(s.tags) ? s.tags.map((t) => t.toLowerCase()) : [];
    const candidate =
      (typeof s.zh_pron === 'string' && s.zh_pron.trim()) ||
      (typeof s.roman === 'string' && s.roman.trim()) ||
      '';
    if (!candidate) continue;

    const hasMandarin = tags.includes('mandarin');
    const hasPinyin = tags.includes('pinyin');
    if (hasMandarin && hasPinyin) {
      return cleanMandarinPinyin(candidate);
    }
    if (!fallbackPinyin && hasPinyin) {
      fallbackPinyin = cleanMandarinPinyin(candidate);
    }
  }

  return fallbackPinyin;
}

function extractZhAltScript(
  headword: string,
  forms: KaikkiForm[] | undefined,
  cedict: CedictEntry | undefined
): string | null {
  if (Array.isArray(forms)) {
    for (const f of forms) {
      const form = typeof f.form === 'string' ? f.form.trim() : '';
      if (!form || form === headword) continue;
      const tags = Array.isArray(f.tags) ? f.tags.map((t) => t.toLowerCase()) : [];
      if (tags.includes('traditional') || tags.includes('simplified')) {
        return form;
      }
    }
  }
  if (cedict && cedict.traditional !== headword) {
    return cedict.traditional;
  }
  return null;
}

function mapTranslationLang(t: KaikkiTranslation): 'ru' | 'zh' | null {
  const code = (t.lang_code ?? t.code ?? '').toLowerCase().trim();
  if (code === 'ru') return 'ru';
  if (ZH_LANG_CODES.has(code)) return 'zh';
  return null;
}

function extractConciseEnglishGlosses(senses: EntrySense[], maxCount = 6): string[] {
  const seen = new Set<string>();
  const results: string[] = [];

  for (const sense of senses.slice(0, 3)) {
    for (const rawGloss of sense.glosses) {
      const cleaned = rawGloss
        .replace(/\([^)]*\)/g, ' ')
        .replace(/\[[^\]]*\]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

      const parts = cleaned.split(/[;,]/);
      for (const part of parts) {
        const phrase = part.replace(/^[^A-Za-z]+|[^A-Za-z']+$/g, '').trim();
        if (phrase.length < 2 || phrase.length > 36) continue;
        if (/^(see|variant of|alternative form of|abbreviation of|cl:|classifier:|surname\s)/i.test(phrase)) {
          continue;
        }
        if (!/^[A-Za-z][A-Za-z' -]*$/.test(phrase)) continue;

        const words = phrase.split(/\s+/);
        if (words.length === 0 || words.length > 3) continue;

        const norm = normalizeHeadword(phrase);
        if (!norm || seen.has(norm)) continue;
        seen.add(norm);
        results.push(phrase);
        if (results.length >= maxCount) return results;
      }
    }
  }

  return results;
}

function computeRankScore(params: {
  lang: Lang;
  headword: string;
  senses: EntrySense[];
  linkCount: number;
  targetLangCount: number;
  hasIpa: boolean;
  hasEtymology: boolean;
  hasForms: boolean;
  source: string;
}): number {
  let score = 0;

  score += Math.min(params.senses.length, 10) * 4;

  let exampleCount = 0;
  for (const s of params.senses) {
    if (s.examples) exampleCount += s.examples.length;
  }
  score += Math.min(exampleCount, 12) * 2.5;
  score += Math.min(params.linkCount, MAX_LINKS_PER_LANG) * 3;
  if (params.targetLangCount >= 2) score += 12;
  if (params.source.includes('cedict')) score += 8;
  if (params.hasIpa) score += 3;
  if (params.hasEtymology) score += 3;
  if (params.hasForms) score += 3;

  const charLen = [...params.headword].length;
  if (params.lang === 'zh') {
    if (charLen >= 1 && charLen <= 4) score += 5;
    else if (charLen > 8) score -= 5;
  } else {
    if (charLen >= 2 && charLen <= 14 && !params.headword.includes(' ')) score += 5;
    else if (charLen > 30 || params.headword.split(' ').length > 3) score -= 5;
  }

  return Math.round(score * 100) / 100;
}

function parseCliArgs(argv: string[]): BuildOptions {
  const opts: BuildOptions = {};

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--limit=')) {
      const n = Number(arg.slice('--limit='.length));
      if (!Number.isFinite(n) || n <= 0) {
        throw new Error(`Invalid --limit value: ${arg}`);
      }
      opts.limit = Math.floor(n);
    } else if (arg === '--limit' && argv[i + 1]) {
      const n = Number(argv[++i]);
      if (!Number.isFinite(n) || n <= 0) {
        throw new Error(`Invalid --limit value: ${n}`);
      }
      opts.limit = Math.floor(n);
    } else if (arg.startsWith('--raw-dir=')) {
      opts.rawDir = resolve(arg.slice('--raw-dir='.length));
    } else if (arg === '--raw-dir' && argv[i + 1]) {
      opts.rawDir = resolve(argv[++i]);
    } else if (arg.startsWith('--out=')) {
      opts.outPath = resolve(arg.slice('--out='.length));
    } else if (arg === '--out' && argv[i + 1]) {
      opts.outPath = resolve(argv[++i]);
    } else if (arg === '--quiet' || arg === '-q') {
      opts.quiet = true;
    }
  }

  return opts;
}

export async function buildDatabase(options: BuildOptions = {}): Promise<BuildStats> {
  const tStart = performance.now();
  const rawDir = options.rawDir ?? DEFAULT_RAW_DIR;
  const outPath = options.outPath ?? DEFAULT_OUT_PATH;
  const tmpPath = `${outPath}.tmp`;
  const limit = options.limit;
  const log = (msg: string) => {
    if (!options.quiet) console.log(msg);
  };

  mkdirSync(dirname(outPath), { recursive: true });
  for (const stale of [tmpPath, `${tmpPath}-wal`, `${tmpPath}-shm`]) {
    if (existsSync(stale)) unlinkSync(stale);
  }

  const db = new Database(tmpPath);
  try {
    db.exec('PRAGMA synchronous = OFF;');
    db.exec('PRAGMA journal_mode = MEMORY;');
    db.exec('PRAGMA temp_store = MEMORY;');
    db.exec('PRAGMA cache_size = -128000;');

    const schemaSql = readFileSync(SCHEMA_PATH, 'utf-8');
    db.exec(schemaSql);

    // Temporary unique index to deduplicate links in SQLite without unbounded JS heap
    db.exec(
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_links_dedup ON links(src_entry_id, dst_lang, dst_word);'
    );

    const insertEntryStmt = db.prepare(`
      INSERT INTO entries (
        lang, headword, headword_norm, display_headword, alt_script, pos,
        pinyin, pinyin_plain, ipa, etymology, senses_json, forms_json,
        relations_json, preview_gloss, bridge_preview_json, source, rank_score
      ) VALUES (
        $lang, $headword, $headword_norm, $display_headword, $alt_script, $pos,
        $pinyin, $pinyin_plain, $ipa, $etymology, $senses_json, $forms_json,
        $relations_json, '', NULL, $source, 0
      )
    `);

    const upsertLinkStmt = db.prepare(`
      INSERT INTO links (
        src_entry_id, src_lang, dst_lang, dst_word, dst_display,
        dst_roman, sense_hint, confidence
      ) VALUES (
        $src_entry_id, $src_lang, $dst_lang, $dst_word, $dst_display,
        $dst_roman, $sense_hint, $confidence
      )
      ON CONFLICT(src_entry_id, dst_lang, dst_word) DO UPDATE SET
        confidence = CASE WHEN excluded.confidence > links.confidence THEN excluded.confidence ELSE links.confidence END,
        dst_roman = COALESCE(links.dst_roman, excluded.dst_roman),
        sense_hint = COALESCE(links.sense_hint, excluded.sense_hint)
    `);

    const primaryEntryMap = new Map<string, number>();
    const registerPrimary = (lang: Lang, normKey: string, entryId: number) => {
      const k = `${lang}\0${normKey}`;
      if (!primaryEntryMap.has(k)) {
        primaryEntryMap.set(k, entryId);
      }
    };

    // ------------------------------------------------------------------
    // Pass 1: CC-CEDICT
    // ------------------------------------------------------------------
    log('[build] Pass 1/6: Parsing CC-CEDICT...');
    const cedictMap = new Map<string, CedictEntry>();
    const cedictRegex = /^(\S+)\s+(\S+)\s+\[([^\]]+)\]\s+\/(.+)\/\s*$/;

    await streamGzipLines(
      resolve(rawDir, 'cedict.txt.gz'),
      (line) => {
        if (line.startsWith('#')) return;
        const m = cedictRegex.exec(line);
        if (!m) return;

        const traditional = m[1];
        const simplified = m[2];
        const pinyinRaw = m[3];
        const glosses = m[4]
          .split('/')
          .map((g) => g.trim())
          .filter((g) => g.length > 0);
        if (glosses.length === 0) return;

        const pinyinMarked = numberedPinyinToMarked(pinyinRaw);
        const pinyinPlain = normalizePinyinPlain(pinyinRaw);

        const existing = cedictMap.get(simplified);
        if (!existing) {
          cedictMap.set(simplified, {
            traditional,
            simplified,
            pinyinMarked,
            pinyinPlain,
            glosses: glosses.slice(0, 12),
          });
        } else {
          // Prefer non-capitalized reading if existing is proper-noun capitalized
          const existingCap = /^[A-Z]/.test(existing.pinyinMarked);
          const newCap = /^[A-Z]/.test(pinyinMarked);
          if (existingCap && !newCap) {
            existing.pinyinMarked = pinyinMarked;
            existing.pinyinPlain = pinyinPlain;
            existing.traditional = traditional;
          }
          const seen = new Set(existing.glosses);
          for (const g of glosses) {
            if (existing.glosses.length >= 12) break;
            if (!seen.has(g)) {
              seen.add(g);
              existing.glosses.push(g);
            }
          }
        }
      },
      limit
    );
    log(`[build] Pass 1 done: ${cedictMap.size} CC-CEDICT headwords loaded.`);

    // ------------------------------------------------------------------
    // Pass 2: Kaikki Russian
    // ------------------------------------------------------------------
    log('[build] Pass 2/6: Compiling Kaikki Russian...');
    let ruCount = 0;
    let ruBatch = 0;
    db.exec('BEGIN');
    await streamGzipLines(
      resolve(rawDir, 'kaikki-ru.jsonl.gz'),
      (line) => {
        let raw: KaikkiEntry;
        try {
          raw = JSON.parse(line) as KaikkiEntry;
        } catch {
          return;
        }
        if (raw.lang_code !== 'ru') return;
        const rawWord = raw.word?.trim();
        if (!rawWord) return;
        if (isPureFormOfStub(raw.senses)) return;

        const senses = extractSenses(raw.senses);
        if (senses.length === 0) return;

        const headword = stripRussianStress(rawWord);
        const headwordNorm = normalizeHeadword(headword);
        if (!headwordNorm) return;

        const displayHeadword = extractCanonicalRussianForm(raw, rawWord);
        const pos = normalizePos(raw.pos);
        const ipa = extractIpa(raw.sounds);
        const etymology = extractEtymology(raw.etymology_text);
        const forms = extractForms(raw.forms);
        const relations = extractRelations(raw);

        const res = insertEntryStmt.run({
          $lang: 'ru',
          $headword: headword,
          $headword_norm: headwordNorm,
          $display_headword: displayHeadword,
          $alt_script: null,
          $pos: pos,
          $pinyin: null,
          $pinyin_plain: null,
          $ipa: ipa,
          $etymology: etymology,
          $senses_json: JSON.stringify(senses),
          $forms_json: forms ? JSON.stringify(forms) : null,
          $relations_json: relations ? JSON.stringify(relations) : null,
          $source: 'kaikki-ru',
        });

        registerPrimary('ru', headwordNorm, Number(res.lastInsertRowid));
        ruCount++;
        ruBatch++;
        if (ruBatch >= BATCH_SIZE) {
          db.exec('COMMIT; BEGIN;');
          ruBatch = 0;
        }
      },
      limit
    );
    db.exec('COMMIT');
    log(`[build] Pass 2 done: ${ruCount} Russian entries inserted.`);

    // ------------------------------------------------------------------
    // Pass 3: Kaikki Chinese + CC-CEDICT Merge
    // ------------------------------------------------------------------
    log('[build] Pass 3/6: Compiling Kaikki Chinese + CC-CEDICT merge...');
    let zhCount = 0;
    let zhBatch = 0;
    const seenZhSimplified = new Set<string>();

    db.exec('BEGIN');
    await streamGzipLines(
      resolve(rawDir, 'kaikki-zh.jsonl.gz'),
      (line) => {
        let raw: KaikkiEntry;
        try {
          raw = JSON.parse(line) as KaikkiEntry;
        } catch {
          return;
        }
        if (raw.lang_code !== 'zh') return;
        const headword = raw.word?.trim();
        if (!headword) return;

        const headwordNorm = normalizeHeadword(headword);
        if (!headwordNorm) return;

        const cedict = cedictMap.get(headword);
        let senses = extractSenses(raw.senses);

        // Skip pure redirect / empty stubs unless CC-CEDICT provides definitions
        const pureStub = isPureFormOfStub(raw.senses);
        if ((senses.length === 0 || pureStub) && cedict) {
          senses = [{ glosses: cedict.glosses }];
        } else if (senses.length === 0 || pureStub) {
          return;
        }

        const altScript = extractZhAltScript(headword, raw.forms, cedict);
        const pinyin = cedict?.pinyinMarked ?? extractMandarinPinyin(raw.sounds) ?? null;
        const pinyinPlain = pinyin
          ? normalizePinyinPlain(pinyin) || cedict?.pinyinPlain || null
          : cedict?.pinyinPlain ?? null;
        const ipa = extractIpa(raw.sounds);
        const etymology = extractEtymology(raw.etymology_text);
        const relations = extractRelations(raw);
        const pos = normalizePos(raw.pos);
        const source = cedict ? 'kaikki-zh+cedict' : 'kaikki-zh';

        const res = insertEntryStmt.run({
          $lang: 'zh',
          $headword: headword,
          $headword_norm: headwordNorm,
          $display_headword: headword,
          $alt_script: altScript,
          $pos: pos,
          $pinyin: pinyin,
          $pinyin_plain: pinyinPlain,
          $ipa: ipa,
          $etymology: etymology,
          $senses_json: JSON.stringify(senses),
          $forms_json: null,
          $relations_json: relations ? JSON.stringify(relations) : null,
          $source: source,
        });

        const entryId = Number(res.lastInsertRowid);
        registerPrimary('zh', headwordNorm, entryId);
        if (altScript) {
          registerPrimary('zh', normalizeHeadword(altScript), entryId);
        }
        seenZhSimplified.add(headword);
        zhCount++;
        zhBatch++;
        if (zhBatch >= BATCH_SIZE) {
          db.exec('COMMIT; BEGIN;');
          zhBatch = 0;
        }
      },
      limit
    );

    // Insert all remaining CC-CEDICT entries not yet in entries
    let cedictOnlyCount = 0;
    for (const [simplified, cedict] of cedictMap) {
      if (seenZhSimplified.has(simplified)) continue;
      const headwordNorm = normalizeHeadword(simplified);
      if (!headwordNorm) continue;

      const altScript = cedict.traditional !== simplified ? cedict.traditional : null;
      const pos = [...simplified].length === 1 ? 'character' : 'other';

      const res = insertEntryStmt.run({
        $lang: 'zh',
        $headword: simplified,
        $headword_norm: headwordNorm,
        $display_headword: simplified,
        $alt_script: altScript,
        $pos: pos,
        $pinyin: cedict.pinyinMarked,
        $pinyin_plain: cedict.pinyinPlain || null,
        $ipa: null,
        $etymology: null,
        $senses_json: JSON.stringify([{ glosses: cedict.glosses }]),
        $forms_json: null,
        $relations_json: null,
        $source: 'cedict',
      });

      const entryId = Number(res.lastInsertRowid);
      registerPrimary('zh', headwordNorm, entryId);
      if (altScript) {
        registerPrimary('zh', normalizeHeadword(altScript), entryId);
      }
      zhCount++;
      cedictOnlyCount++;
      zhBatch++;
      if (zhBatch >= BATCH_SIZE) {
        db.exec('COMMIT; BEGIN;');
        zhBatch = 0;
      }
    }
    db.exec('COMMIT');
    log(
      `[build] Pass 3 done: ${zhCount} Chinese entries inserted (${cedictOnlyCount} CC-CEDICT-only).`
    );

    // ------------------------------------------------------------------
    // Pass 4: Kaikki English + Tri-Lingual Bridge Extraction
    // ------------------------------------------------------------------
    log('[build] Pass 4/6: Compiling Kaikki English & extracting tri-lingual bridges...');
    let enCount = 0;
    let enBatch = 0;

    db.exec('BEGIN');
    await streamGzipLines(
      resolve(rawDir, 'kaikki-en.jsonl.gz'),
      (line) => {
        let raw: KaikkiEntry;
        try {
          raw = JSON.parse(line) as KaikkiEntry;
        } catch {
          return;
        }
        if (raw.lang_code !== 'en') return;
        const headword = raw.word?.trim();
        if (!headword) return;

        const headwordNorm = normalizeHeadword(headword);
        if (!headwordNorm) return;

        const rawTranslations = Array.isArray(raw.translations) ? raw.translations : [];
        const hasUsefulTranslations = rawTranslations.some(
          (t) => mapTranslationLang(t) !== null && typeof t.word === 'string' && t.word.trim().length > 0
        );

        if (isPureFormOfStub(raw.senses) && !hasUsefulTranslations) return;

        const senses = extractSenses(raw.senses);
        if (senses.length === 0) return;

        const pos = normalizePos(raw.pos);
        const ipa = extractIpa(raw.sounds);
        const etymology = extractEtymology(raw.etymology_text);
        const forms = extractForms(raw.forms);
        const relations = extractRelations(raw);

        const res = insertEntryStmt.run({
          $lang: 'en',
          $headword: headword,
          $headword_norm: headwordNorm,
          $display_headword: headword,
          $alt_script: null,
          $pos: pos,
          $pinyin: null,
          $pinyin_plain: null,
          $ipa: ipa,
          $etymology: etymology,
          $senses_json: JSON.stringify(senses),
          $forms_json: forms ? JSON.stringify(forms) : null,
          $relations_json: relations ? JSON.stringify(relations) : null,
          $source: 'kaikki-en',
        });

        const enEntryId = Number(res.lastInsertRowid);
        registerPrimary('en', headwordNorm, enEntryId);
        enCount++;

        // Group ru & zh translations by sense string
        if (hasUsefulTranslations) {
          interface TransItem {
            dstWord: string;
            dstDisplay: string;
            dstRoman: string | null;
            entryId: number | undefined;
          }
          const senseGroups = new Map<string, { ru: TransItem[]; zh: TransItem[] }>();

          for (const t of rawTranslations) {
            const dstLang = mapTranslationLang(t);
            if (!dstLang) continue;
            const rawTarget = typeof t.word === 'string' ? t.word.trim() : '';
            if (!rawTarget) continue;

            let dstDisplay = rawTarget;
            if (dstLang === 'zh') {
              // Filter out non-Hanzi variants like Cyrillic Dungan (e.g. "хуадян", "фи")
              if (!/[\u3400-\u9FFF\uF900-\uFAFF]/.test(rawTarget)) continue;
              // Split "Traditional /Simplified" pairs, preferring Simplified when present
              if (rawTarget.includes('/')) {
                const parts = rawTarget.split('/').map((p) => p.trim()).filter((p) => /[\u3400-\u9FFF\uF900-\uFAFF]/.test(p));
                if (parts.length > 0) {
                  dstDisplay = parts[parts.length - 1];
                }
              }
            } else if (dstLang === 'ru') {
              if (!/[\u0400-\u04FF]/.test(rawTarget)) continue;
            }

            const dstWord = normalizeHeadword(dstDisplay);
            if (!dstWord) continue;

            const dstRoman =
              (typeof t.roman === 'string' && t.roman.trim()) ||
              (dstLang === 'zh' ? cedictMap.get(dstDisplay)?.pinyinMarked ?? null : null);
            const senseHint = typeof t.sense === 'string' ? t.sense.trim() : '';

            // Direct en -> ru / en -> zh
            upsertLinkStmt.run({
              $src_entry_id: enEntryId,
              $src_lang: 'en',
              $dst_lang: dstLang,
              $dst_word: dstWord,
              $dst_display: dstDisplay,
              $dst_roman: dstRoman,
              $sense_hint: senseHint || null,
              $confidence: 1.0,
            });

            const targetEntryId = primaryEntryMap.get(`${dstLang}\0${dstWord}`);
            if (targetEntryId !== undefined) {
              // Reverse ru -> en / zh -> en
              upsertLinkStmt.run({
                $src_entry_id: targetEntryId,
                $src_lang: dstLang,
                $dst_lang: 'en',
                $dst_word: headwordNorm,
                $dst_display: headword,
                $dst_roman: null,
                $sense_hint: senseHint || null,
                $confidence: 1.0,
              });
            }

            let group = senseGroups.get(senseHint);
            if (!group) {
              group = { ru: [], zh: [] };
              senseGroups.set(senseHint, group);
            }
            const bucket = dstLang === 'ru' ? group.ru : group.zh;
            if (bucket.length < MAX_BRIDGE_PER_SENSE_SIDE) {
              bucket.push({
                dstWord,
                dstDisplay,
                dstRoman,
                entryId: targetEntryId,
              });
            }
          }

          // Emit bidirectional ru <-> zh bridges for every sense having both ru and zh
          for (const [senseKey, group] of senseGroups) {
            if (group.ru.length === 0 || group.zh.length === 0) continue;
            const bridgeHint = senseKey || headword;

            for (const ruItem of group.ru) {
              for (const zhItem of group.zh) {
                if (ruItem.entryId !== undefined) {
                  upsertLinkStmt.run({
                    $src_entry_id: ruItem.entryId,
                    $src_lang: 'ru',
                    $dst_lang: 'zh',
                    $dst_word: zhItem.dstWord,
                    $dst_display: zhItem.dstDisplay,
                    $dst_roman: zhItem.dstRoman,
                    $sense_hint: bridgeHint,
                    $confidence: 0.9,
                  });
                }
                if (zhItem.entryId !== undefined) {
                  upsertLinkStmt.run({
                    $src_entry_id: zhItem.entryId,
                    $src_lang: 'zh',
                    $dst_lang: 'ru',
                    $dst_word: ruItem.dstWord,
                    $dst_display: ruItem.dstDisplay,
                    $dst_roman: ruItem.dstRoman,
                    $sense_hint: bridgeHint,
                    $confidence: 0.9,
                  });
                }
              }
            }
          }
        }

        enBatch++;
        if (enBatch >= BATCH_SIZE) {
          db.exec('COMMIT; BEGIN;');
          enBatch = 0;
        }
      },
      limit
    );
    db.exec('COMMIT');
    log(`[build] Pass 4 done: ${enCount} English entries inserted.`);

    // Free large maps no longer needed
    cedictMap.clear();
    primaryEntryMap.clear();

    // ------------------------------------------------------------------
    // Pass 5: Secondary Gloss Bridge & Preview Hydration
    // ------------------------------------------------------------------
    log('[build] Pass 5/6: Secondary gloss bridge, link capping, and preview hydration...');

    // 5a. Derive concise EN links from glosses for RU/ZH entries with no EN links yet
    const selectUnlinkedStmt = db.prepare(`
      SELECT id, lang, senses_json
      FROM entries
      WHERE id > ? AND lang IN ('ru', 'zh')
        AND NOT EXISTS (
          SELECT 1 FROM links
          WHERE links.src_entry_id = entries.id AND links.dst_lang = 'en'
        )
      ORDER BY id ASC
      LIMIT ?
    `);

    let secondaryCursor = 0;
    let secondaryLinksAdded = 0;
    while (true) {
      const rows = selectUnlinkedStmt.all(secondaryCursor, BATCH_SIZE) as Array<{
        id: number;
        lang: Lang;
        senses_json: string;
      }>;
      if (rows.length === 0) break;

      db.exec('BEGIN');
      for (const row of rows) {
        secondaryCursor = row.id;
        let senses: EntrySense[];
        try {
          senses = JSON.parse(row.senses_json) as EntrySense[];
        } catch {
          continue;
        }
        const phrases = extractConciseEnglishGlosses(senses, 6);
        for (const phrase of phrases) {
          const dstWord = normalizeHeadword(phrase);
          if (!dstWord) continue;
          upsertLinkStmt.run({
            $src_entry_id: row.id,
            $src_lang: row.lang,
            $dst_lang: 'en',
            $dst_word: dstWord,
            $dst_display: phrase,
            $dst_roman: null,
            $sense_hint: null,
            $confidence: 0.75,
          });
          secondaryLinksAdded++;
        }
      }
      db.exec('COMMIT');
    }

    // 5a-2. Reverse-populate EN -> RU and EN -> ZH from RU/ZH -> EN gloss links
    // (fills in English words like "dog" whose Wiktionary /translations subpage is external)
    db.exec(`
      CREATE TEMP TABLE tmp_primary_en AS
      SELECT headword_norm, MIN(id) AS entry_id
      FROM entries
      WHERE lang = 'en'
      GROUP BY headword_norm;
      CREATE UNIQUE INDEX idx_tmp_primary_en ON tmp_primary_en(headword_norm);
    `);

    db.exec(`
      INSERT OR IGNORE INTO links (
        src_entry_id, src_lang, dst_lang, dst_word, dst_display, dst_roman, sense_hint, confidence
      )
      SELECT
        pe.entry_id,
        'en',
        e.lang,
        e.headword_norm,
        e.display_headword,
        e.pinyin,
        NULL,
        0.85
      FROM (
        SELECT
          l.dst_word AS en_norm,
          e.lang,
          e.headword_norm,
          e.display_headword,
          e.pinyin,
          ROW_NUMBER() OVER (
            PARTITION BY l.dst_word, e.lang
            ORDER BY l.confidence DESC, LENGTH(e.headword_norm) ASC, e.id ASC
          ) AS rn
        FROM links l
        JOIN entries e ON e.id = l.src_entry_id
        WHERE l.src_lang IN ('ru', 'zh') AND l.dst_lang = 'en'
      ) e
      JOIN tmp_primary_en pe ON pe.headword_norm = e.en_norm
      WHERE e.rn <= 10;
    `);

    // 5a-3. Pivot RU <-> ZH via shared exact English gloss for entries lacking direct RU<->ZH links
    db.exec(`
      CREATE TEMP TABLE tmp_en_to_top_ru AS
      SELECT dst_word AS en_norm, src_entry_id AS ru_id, e.headword_norm AS ru_word, e.display_headword AS ru_display
      FROM (
        SELECT
          l.dst_word,
          l.src_entry_id,
          ROW_NUMBER() OVER (
            PARTITION BY l.dst_word
            ORDER BY l.confidence DESC, LENGTH(e.headword_norm) ASC, e.id ASC
          ) AS rn
        FROM links l
        JOIN entries e ON e.id = l.src_entry_id
        WHERE l.src_lang = 'ru' AND l.dst_lang = 'en'
      ) ranked
      JOIN entries e ON e.id = ranked.src_entry_id
      WHERE ranked.rn <= 4;
      CREATE INDEX idx_tmp_en_ru ON tmp_en_to_top_ru(en_norm);

      CREATE TEMP TABLE tmp_en_to_top_zh AS
      SELECT dst_word AS en_norm, src_entry_id AS zh_id, e.headword_norm AS zh_word, e.display_headword AS zh_display, e.pinyin AS zh_pinyin
      FROM (
        SELECT
          l.dst_word,
          l.src_entry_id,
          ROW_NUMBER() OVER (
            PARTITION BY l.dst_word
            ORDER BY
              CASE WHEN e.source LIKE '%cedict%' THEN 0 ELSE 1 END,
              l.confidence DESC,
              LENGTH(e.headword_norm) ASC,
              e.id ASC
          ) AS rn
        FROM links l
        JOIN entries e ON e.id = l.src_entry_id
        WHERE l.src_lang = 'zh' AND l.dst_lang = 'en'
      ) ranked
      JOIN entries e ON e.id = ranked.src_entry_id
      WHERE ranked.rn <= 4;
      CREATE INDEX idx_tmp_en_zh ON tmp_en_to_top_zh(en_norm);
    `);

    db.exec(`
      INSERT OR IGNORE INTO links (
        src_entry_id, src_lang, dst_lang, dst_word, dst_display, dst_roman, sense_hint, confidence
      )
      SELECT
        r.ru_id, 'ru', 'zh', z.zh_word, z.zh_display, z.zh_pinyin, r.en_norm, 0.72
      FROM tmp_en_to_top_ru r
      JOIN tmp_en_to_top_zh z ON z.en_norm = r.en_norm;

      INSERT OR IGNORE INTO links (
        src_entry_id, src_lang, dst_lang, dst_word, dst_display, dst_roman, sense_hint, confidence
      )
      SELECT
        z.zh_id, 'zh', 'ru', r.ru_word, r.ru_display, NULL, z.en_norm, 0.72
      FROM tmp_en_to_top_zh z
      JOIN tmp_en_to_top_ru r ON r.en_norm = z.en_norm;

      DROP TABLE IF EXISTS tmp_primary_en;
      DROP TABLE IF EXISTS tmp_en_to_top_ru;
      DROP TABLE IF EXISTS tmp_en_to_top_zh;
    `);

    // 5b. Cap links at MAX_LINKS_PER_LANG per (src_entry_id, dst_lang) and drop temp unique index
    db.exec(`
      DELETE FROM links WHERE id IN (
        SELECT id FROM (
          SELECT id, ROW_NUMBER() OVER (
            PARTITION BY src_entry_id, dst_lang
            ORDER BY confidence DESC, id ASC
          ) AS rn
          FROM links
        )
        WHERE rn > ${MAX_LINKS_PER_LANG}
      );
    `);
    db.exec('DROP INDEX IF EXISTS idx_links_dedup;');

    // 5c. Hydrate preview_gloss, bridge_preview_json, and rank_score in batches
    const selectEntriesBatchStmt = db.prepare(`
      SELECT id, lang, headword, ipa, etymology, senses_json, forms_json, source
      FROM entries
      WHERE id > ?
      ORDER BY id ASC
      LIMIT ?
    `);

    const selectLinksRangeStmt = db.prepare(`
      SELECT src_entry_id, dst_lang, dst_display
      FROM links
      WHERE src_entry_id BETWEEN ? AND ?
      ORDER BY src_entry_id ASC, dst_lang ASC, confidence DESC, id ASC
    `);

    const updatePreviewStmt = db.prepare(`
      UPDATE entries
      SET preview_gloss = $preview_gloss,
          bridge_preview_json = $bridge_preview_json,
          rank_score = $rank_score
      WHERE id = $id
    `);

    let hydrateCursor = 0;
    while (true) {
      const rows = selectEntriesBatchStmt.all(hydrateCursor, BATCH_SIZE) as Array<{
        id: number;
        lang: Lang;
        headword: string;
        ipa: string | null;
        etymology: string | null;
        senses_json: string;
        forms_json: string | null;
        source: string;
      }>;
      if (rows.length === 0) break;

      const minId = rows[0].id;
      const maxId = rows[rows.length - 1].id;
      hydrateCursor = maxId;

      const linkRows = selectLinksRangeStmt.all(minId, maxId) as Array<{
        src_entry_id: number;
        dst_lang: Lang;
        dst_display: string;
      }>;

      const linksByEntry = new Map<
        number,
        { preview: BridgePreview; total: number; langs: Set<Lang> }
      >();
      for (const lr of linkRows) {
        let info = linksByEntry.get(lr.src_entry_id);
        if (!info) {
          info = { preview: {}, total: 0, langs: new Set<Lang>() };
          linksByEntry.set(lr.src_entry_id, info);
        }
        info.total++;
        info.langs.add(lr.dst_lang);
        const arr = info.preview[lr.dst_lang] ?? [];
        if (arr.length < 3 && !arr.includes(lr.dst_display)) {
          arr.push(lr.dst_display);
          info.preview[lr.dst_lang] = arr;
        }
      }

      db.exec('BEGIN');
      for (const row of rows) {
        let senses: EntrySense[] = [];
        try {
          senses = JSON.parse(row.senses_json) as EntrySense[];
        } catch {
          senses = [];
        }

        const firstGloss = senses[0]?.glosses[0] ?? '';
        const previewGloss = firstGloss ? truncateText(firstGloss, MAX_PREVIEW_GLOSS_LEN) : '';
        const linkInfo = linksByEntry.get(row.id);
        const bridgePreviewJson =
          linkInfo && Object.keys(linkInfo.preview).length > 0
            ? JSON.stringify(linkInfo.preview)
            : null;

        const rankScore = computeRankScore({
          lang: row.lang,
          headword: row.headword,
          senses,
          linkCount: linkInfo?.total ?? 0,
          targetLangCount: linkInfo?.langs.size ?? 0,
          hasIpa: row.ipa !== null,
          hasEtymology: row.etymology !== null,
          hasForms: row.forms_json !== null,
          source: row.source,
        });

        updatePreviewStmt.run({
          $id: row.id,
          $preview_gloss: previewGloss,
          $bridge_preview_json: bridgePreviewJson,
          $rank_score: rankScore,
        });
      }
      db.exec('COMMIT');
    }
    log(`[build] Pass 5 done (${secondaryLinksAdded} secondary EN gloss links added).`);

    // ------------------------------------------------------------------
    // Pass 6: FTS5 Index & Meta
    // ------------------------------------------------------------------
    log('[build] Pass 6/6: Populating FTS5 index & metadata...');
    const selectFtsBatchStmt = db.prepare(`
      SELECT id, headword, alt_script, pinyin_plain, senses_json
      FROM entries
      WHERE id > ?
      ORDER BY id ASC
      LIMIT ?
    `);

    const selectFtsLinksRangeStmt = db.prepare(`
      SELECT src_entry_id, dst_display, dst_roman
      FROM links
      WHERE src_entry_id BETWEEN ? AND ?
      ORDER BY src_entry_id ASC, confidence DESC, id ASC
    `);

    const insertFtsStmt = db.prepare(`
      INSERT INTO entries_fts (rowid, headword, alt_script, pinyin_plain, gloss_text, bridge_text)
      VALUES ($rowid, $headword, $alt_script, $pinyin_plain, $gloss_text, $bridge_text)
    `);

    let ftsCursor = 0;
    while (true) {
      const rows = selectFtsBatchStmt.all(ftsCursor, BATCH_SIZE) as Array<{
        id: number;
        headword: string;
        alt_script: string | null;
        pinyin_plain: string | null;
        senses_json: string;
      }>;
      if (rows.length === 0) break;

      const minId = rows[0].id;
      const maxId = rows[rows.length - 1].id;
      ftsCursor = maxId;

      const linkRows = selectFtsLinksRangeStmt.all(minId, maxId) as Array<{
        src_entry_id: number;
        dst_display: string;
        dst_roman: string | null;
      }>;

      const bridgeTextByEntry = new Map<number, string[]>();
      for (const lr of linkRows) {
        let parts = bridgeTextByEntry.get(lr.src_entry_id);
        if (!parts) {
          parts = [];
          bridgeTextByEntry.set(lr.src_entry_id, parts);
        }
        parts.push(lr.dst_display);
        if (lr.dst_roman) parts.push(lr.dst_roman);
      }

      db.exec('BEGIN');
      for (const row of rows) {
        let glossText = '';
        try {
          const senses = JSON.parse(row.senses_json) as EntrySense[];
          const allGlosses: string[] = [];
          for (const s of senses) {
            for (const g of s.glosses) {
              allGlosses.push(g);
            }
          }
          glossText = allGlosses.join(' ; ').slice(0, 1500);
        } catch {
          glossText = '';
        }

        const bridgeParts = bridgeTextByEntry.get(row.id);
        const bridgeText = bridgeParts ? bridgeParts.join(' ').slice(0, 1000) : '';

        insertFtsStmt.run({
          $rowid: row.id,
          $headword: row.headword,
          $alt_script: row.alt_script ?? '',
          $pinyin_plain: row.pinyin_plain ?? '',
          $gloss_text: glossText,
          $bridge_text: bridgeText,
        });
      }
      db.exec('COMMIT');
    }

    const totalEntries = (
      db.query('SELECT COUNT(*) AS c FROM entries').get() as { c: number }
    ).c;
    const totalLinks = (
      db.query('SELECT COUNT(*) AS c FROM links').get() as { c: number }
    ).c;

    const upsertMetaStmt = db.prepare(
      'INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)'
    );
    db.exec('BEGIN');
    upsertMetaStmt.run('built_at', new Date().toISOString());
    upsertMetaStmt.run('schema_version', '1');
    upsertMetaStmt.run('entries_total', String(totalEntries));
    upsertMetaStmt.run('entries_ru', String(ruCount));
    upsertMetaStmt.run('entries_en', String(enCount));
    upsertMetaStmt.run('entries_zh', String(zhCount));
    upsertMetaStmt.run('links_total', String(totalLinks));
    db.exec('COMMIT');

    // Switch back to compact journal mode and analyze for optimal read-only query plans
    db.exec('PRAGMA journal_mode = DELETE;');
    db.exec('ANALYZE;');
    db.close();

    renameSync(tmpPath, outPath);

    const elapsedMs = Math.round(performance.now() - tStart);
    log(
      `[build] Complete in ${(elapsedMs / 1000).toFixed(2)}s -> ${outPath} ` +
        `(entries: ${totalEntries} [ru=${ruCount}, en=${enCount}, zh=${zhCount}], links: ${totalLinks})`
    );

    return {
      entriesTotal: totalEntries,
      entriesRu: ruCount,
      entriesEn: enCount,
      entriesZh: zhCount,
      linksTotal: totalLinks,
      cedictCount: cedictOnlyCount,
      elapsedMs,
    };
  } catch (err) {
    try {
      db.close();
    } catch {
      // ignore close errors
    }
    if (existsSync(tmpPath)) {
      try {
        unlinkSync(tmpPath);
      } catch {
        // ignore cleanup errors
      }
    }
    throw err;
  }
}

if (import.meta.main) {
  const opts = parseCliArgs(process.argv.slice(2));
  buildDatabase(opts).catch((err) => {
    console.error('[build] Error:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
