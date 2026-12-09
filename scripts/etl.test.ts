import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  convertPinyinSyllable,
  detectScript,
  normalizeHeadword,
  normalizePinyinPlain,
  normalizePos,
  numberedPinyinToMarked,
  stripRussianStress,
} from '../shared/normalize';
import type { BridgePreview, EntrySense, InflectionForm, SemanticRelations } from '../shared/types';
import { buildDatabase } from './build-db';

function writeGzipFile(path: string, content: string): void {
  const compressed = Bun.gzipSync(new TextEncoder().encode(content));
  writeFileSync(path, compressed);
}

describe('shared/normalize', () => {
  test('normalizeHeadword strips Russian stress and maps ё to е', () => {
    expect(normalizeHeadword('  Приве\u0301т  ')).toBe('привет');
    expect(normalizeHeadword('ёлка')).toBe('елка');
    expect(normalizeHeadword('Ёжик')).toBe('ежик');
    expect(normalizeHeadword('во\u0301да\u0300')).toBe('вода');
  });

  test('stripRussianStress removes stress while preserving ё and casing', () => {
    expect(stripRussianStress('Приве\u0301т')).toBe('Привет');
    expect(stripRussianStress('Ёлка')).toBe('Ёлка');
    expect(stripRussianStress('самолёт')).toBe('самолёт');
  });

  test('convertPinyinSyllable and numberedPinyinToMarked handle tones and ü/v/u:', () => {
    expect(convertPinyinSyllable('zhong1')).toBe('zhōng');
    expect(convertPinyinSyllable('guo2')).toBe('guó');
    expect(convertPinyinSyllable('ni3')).toBe('nǐ');
    expect(convertPinyinSyllable('hao3')).toBe('hǎo');
    expect(convertPinyinSyllable('lv4')).toBe('lǜ');
    expect(convertPinyinSyllable('nu:3')).toBe('nǚ');
    expect(convertPinyinSyllable('gou3')).toBe('gǒu');
    expect(convertPinyinSyllable('ma5')).toBe('ma');
    expect(convertPinyinSyllable('Zhong1')).toBe('Zhōng');
    expect(numberedPinyinToMarked('ni3 hao3')).toBe('nǐ hǎo');
    expect(numberedPinyinToMarked('Zhong1 guo2')).toBe('Zhōng guó');
  });

  test('normalizePinyinPlain outputs toneless space-separated and compact forms', () => {
    expect(normalizePinyinPlain('nǐ hǎo')).toBe('ni hao nihao');
    expect(normalizePinyinPlain('ni3 hao3')).toBe('ni hao nihao');
    expect(normalizePinyinPlain('lǜ')).toBe('lv');
    expect(normalizePinyinPlain('nu:3 ren2')).toBe('nv ren nvren');
    expect(normalizePinyinPlain('shuǐ')).toBe('shui');
  });

  test('detectScript classifies cyrillic, hanzi, latin, and mixed', () => {
    expect(detectScript('привет')).toBe('cyrillic');
    expect(detectScript('你好')).toBe('hanzi');
    expect(detectScript('water')).toBe('latin');
    expect(detectScript('ni hao')).toBe('latin');
    expect(detectScript('hello 世界')).toBe('mixed');
    expect(detectScript('привет world')).toBe('mixed');
  });

  test('normalizePos maps raw POS labels to normalized values', () => {
    expect(normalizePos('noun')).toBe('noun');
    expect(normalizePos('adjective')).toBe('adj');
    expect(normalizePos('intj')).toBe('interj');
    expect(normalizePos('proper noun')).toBe('name');
    expect(normalizePos('idiom')).toBe('phrase');
    expect(normalizePos('unknown_pos')).toBe('other');
    expect(normalizePos(undefined)).toBe('other');
  });
});

describe('scripts/build-db end-to-end ETL pipeline', () => {
  let tempDir: string;
  let rawDir: string;
  let dbPath: string;

  beforeAll(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'dict-etl-test-'));
    rawDir = join(tempDir, 'raw');
    dbPath = join(tempDir, 'dictionary.sqlite');

    // Create raw directory by writing files after mkdir
    Bun.spawnSync(['mkdir', '-p', rawDir]);

    // 1. CC-CEDICT fixture
    const cedictFixture = [
      '# CC-CEDICT fixture header',
      '水 水 [shui3] /water/river/liquid/',
      '中國 中国 [Zhong1 guo2] /China/',
      '蘋果 苹果 [ping2 guo3] /apple/CL:個|个[ge4]/',
      '學習 学习 [xue2 xi2] /to learn/to study/',
    ].join('\n');
    writeGzipFile(join(rawDir, 'cedict.txt.gz'), cedictFixture);

    // 2. Kaikki Russian fixture
    const ruEntries = [
      // Real Russian noun with stress, forms, examples, relations
      {
        word: 'вода',
        lang_code: 'ru',
        pos: 'noun',
        etymology_text: 'From Proto-Slavic *voda.',
        sounds: [{ ipa: '[vɐˈda]' }],
        forms: [
          { form: 'вода́', tags: ['canonical'] },
          { form: 'table-meta', tags: ['table-tags'] },
          { form: 'voda', tags: ['romanization'] },
          { form: 'воды́', tags: ['genitive', 'singular'] },
          { form: 'воде́', tags: ['dative', 'singular'] },
        ],
        senses: [
          {
            glosses: ['water (clear liquid H2O)'],
            tags: ['uncountable'],
            examples: [
              {
                text: 'Стака́н воды́.',
                roman: 'Stakán vodý.',
                english: 'A glass of water.',
              },
            ],
          },
        ],
        synonyms: [{ word: 'влага' }],
        related: [{ word: 'водный' }],
      },
      // Russian word with no direct English translation -> should get secondary gloss bridge
      {
        word: 'ёжик',
        lang_code: 'ru',
        pos: 'noun',
        sounds: [{ ipa: '[ˈjɵʐɨk]' }],
        forms: [{ form: 'ёжик', tags: ['canonical'] }],
        senses: [{ glosses: ['little hedgehog; small hedgehog'] }],
      },
      // Pure form-of stub -> must be skipped
      {
        word: 'воды',
        lang_code: 'ru',
        pos: 'noun',
        senses: [
          {
            glosses: ['genitive singular of вода'],
            form_of: [{ word: 'вода' }],
            tags: ['form-of'],
          },
        ],
      },
    ];
    writeGzipFile(
      join(rawDir, 'kaikki-ru.jsonl.gz'),
      ruEntries.map((e) => JSON.stringify(e)).join('\n')
    );

    // 3. Kaikki Chinese fixture
    const zhEntries = [
      // Has Mandarin Pinyin & senses
      {
        word: '水',
        lang_code: 'zh',
        pos: 'noun',
        etymology_text: 'Pictogram of flowing water.',
        sounds: [
          { zh_pron: 'shuǐ', tags: ['Mandarin', 'Pinyin'] },
          { ipa: '/ʂweɪ̯²¹⁴/' },
        ],
        senses: [
          {
            glosses: ['water'],
            examples: [
              {
                text: '喝水',
                roman: 'hē shuǐ',
                translation: 'to drink water',
              },
            ],
          },
        ],
        derived: [{ word: '水果' }],
      },
      // Missing pinyin & glosses in Kaikki -> should merge from CC-CEDICT
      {
        word: '中国',
        lang_code: 'zh',
        pos: 'name',
        forms: [{ form: '中國', tags: ['Traditional'] }],
        senses: [],
      },
      // Pure stub NOT in CC-CEDICT -> should be skipped
      {
        word: '空壳',
        lang_code: 'zh',
        pos: 'noun',
        senses: [],
      },
    ];
    writeGzipFile(
      join(rawDir, 'kaikki-zh.jsonl.gz'),
      zhEntries.map((e) => JSON.stringify(e)).join('\n')
    );

    // 4. Kaikki English fixture with RU & ZH translations sharing a sense
    const enEntries = [
      {
        word: 'water',
        lang_code: 'en',
        pos: 'noun',
        etymology_text: 'From Old English wæter.',
        sounds: [{ ipa: '/ˈwɔːtə(ɹ)/' }],
        senses: [
          {
            glosses: ['Clear liquid having the chemical formula H2O.'],
            examples: [{ text: 'Please give me some water.' }],
          },
        ],
        translations: [
          {
            word: 'вода́',
            lang_code: 'ru',
            roman: 'vodá',
            sense: 'clear liquid H2O',
          },
          {
            word: '水',
            lang_code: 'cmn',
            roman: 'shuǐ',
            sense: 'clear liquid H2O',
          },
        ],
      },
      // Pure form-of stub without translations -> must be skipped
      {
        word: 'waters',
        lang_code: 'en',
        pos: 'noun',
        senses: [
          {
            glosses: ['plural of water'],
            form_of: [{ word: 'water' }],
            tags: ['form-of'],
          },
        ],
      },
    ];
    writeGzipFile(
      join(rawDir, 'kaikki-en.jsonl.gz'),
      enEntries.map((e) => JSON.stringify(e)).join('\n')
    );
  });

  afterAll(() => {
    if (tempDir && existsSync(tempDir)) {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test('runs all 6 passes and produces a valid, searchable tri-lingual SQLite database', async () => {
    const stats = await buildDatabase({
      rawDir,
      outPath: dbPath,
      quiet: true,
    });

    expect(existsSync(dbPath)).toBe(true);
    expect(existsSync(`${dbPath}.tmp`)).toBe(false);

    // 2 RU (вода, ёжик; воды skipped) + 4 ZH (水, 中国 merged, 苹果 & 学习 from CEDICT; 空壳 skipped) + 1 EN (water; waters skipped)
    expect(stats.entriesRu).toBe(2);
    expect(stats.entriesZh).toBe(4);
    expect(stats.entriesEn).toBe(1);
    expect(stats.entriesTotal).toBe(7);

    const db = new Database(dbPath, { readonly: true });
    try {
      // Check Russian entry: stress display, filtered forms, relations, examples
      const voda = db
        .query(`SELECT * FROM entries WHERE lang = 'ru' AND headword_norm = 'вода'`)
        .get() as Record<string, unknown>;
      expect(voda).toBeTruthy();
      expect(voda.display_headword).toBe('вода́');
      expect(voda.ipa).toBe('[vɐˈda]');
      expect(voda.preview_gloss).toBe('water (clear liquid H2O)');
      expect(Number(voda.rank_score)).toBeGreaterThan(0);

      const forms = JSON.parse(String(voda.forms_json)) as InflectionForm[];
      expect(forms.length).toBe(2);
      expect(forms.map((f) => f.form)).toEqual(['воды́', 'воде́']);

      const relations = JSON.parse(String(voda.relations_json)) as SemanticRelations;
      expect(relations.synonyms).toEqual(['влага']);
      expect(relations.related).toEqual(['водный']);

      // Pure form-of stub skipped
      const stub = db
        .query(`SELECT * FROM entries WHERE lang = 'ru' AND headword = 'воды'`)
        .get();
      expect(stub).toBeNull();

      // Check Chinese merged entry (中国 got pinyin & glosses from CC-CEDICT)
      const zhongguo = db
        .query(`SELECT * FROM entries WHERE lang = 'zh' AND headword = '中国'`)
        .get() as Record<string, unknown>;
      expect(zhongguo).toBeTruthy();
      expect(zhongguo.alt_script).toBe('中國');
      expect(zhongguo.pinyin).toBe('Zhōng guó');
      expect(zhongguo.pinyin_plain).toBe('zhong guo zhongguo');
      expect(zhongguo.source).toBe('kaikki-zh+cedict');
      const zgSenses = JSON.parse(String(zhongguo.senses_json)) as EntrySense[];
      expect(zgSenses[0].glosses).toContain('China');

      // Check CC-CEDICT-only entry (苹果)
      const pingguo = db
        .query(`SELECT * FROM entries WHERE lang = 'zh' AND headword = '苹果'`)
        .get() as Record<string, unknown>;
      expect(pingguo).toBeTruthy();
      expect(pingguo.alt_script).toBe('蘋果');
      expect(pingguo.pinyin).toBe('píng guǒ');
      expect(pingguo.source).toBe('cedict');

      // Check tri-lingual links on EN "water"
      const water = db
        .query(`SELECT id, bridge_preview_json FROM entries WHERE lang = 'en' AND headword = 'water'`)
        .get() as { id: number; bridge_preview_json: string };
      expect(water).toBeTruthy();
      const waterLinks = db
        .query(`SELECT dst_lang, dst_word, dst_display, confidence, sense_hint FROM links WHERE src_entry_id = ?`)
        .all(water.id) as Array<{
        dst_lang: string;
        dst_word: string;
        dst_display: string;
        confidence: number;
        sense_hint: string | null;
      }>;
      expect(waterLinks.find((l) => l.dst_lang === 'ru')?.dst_word).toBe('вода');
      expect(waterLinks.find((l) => l.dst_lang === 'ru')?.confidence).toBe(1.0);
      expect(waterLinks.find((l) => l.dst_lang === 'zh')?.dst_word).toBe('水');
      expect(waterLinks.find((l) => l.dst_lang === 'zh')?.confidence).toBe(1.0);

      const waterBridgePreview = JSON.parse(water.bridge_preview_json) as BridgePreview;
      expect(waterBridgePreview.ru).toContain('вода́');
      expect(waterBridgePreview.zh).toContain('水');

      // Check bidirectional RU <-> ZH bridge (вода <-> 水) with confidence 0.9
      const vodaToZh = db
        .query(`SELECT dst_word, dst_roman, confidence, sense_hint FROM links WHERE src_entry_id = ? AND dst_lang = 'zh'`)
        .get(Number(voda.id)) as {
        dst_word: string;
        dst_roman: string | null;
        confidence: number;
        sense_hint: string | null;
      };
      expect(vodaToZh).toBeTruthy();
      expect(vodaToZh.dst_word).toBe('水');
      expect(vodaToZh.dst_roman).toBe('shuǐ');
      expect(vodaToZh.confidence).toBe(0.9);
      expect(vodaToZh.sense_hint).toBe('clear liquid H2O');

      const shui = db
        .query(`SELECT id FROM entries WHERE lang = 'zh' AND headword = '水'`)
        .get() as { id: number };
      const shuiToRu = db
        .query(`SELECT dst_word, confidence, sense_hint FROM links WHERE src_entry_id = ? AND dst_lang = 'ru'`)
        .get(shui.id) as { dst_word: string; confidence: number; sense_hint: string | null };
      expect(shuiToRu).toBeTruthy();
      expect(shuiToRu.dst_word).toBe('вода');
      expect(shuiToRu.confidence).toBe(0.9);
      expect(shuiToRu.sense_hint).toBe('clear liquid H2O');

      // Check secondary gloss bridge for ёжик (no direct EN translation)
      const yozhik = db
        .query(`SELECT id FROM entries WHERE lang = 'ru' AND headword_norm = 'ежик'`)
        .get() as { id: number };
      expect(yozhik).toBeTruthy();
      const yozhikEnLinks = db
        .query(`SELECT dst_display, confidence FROM links WHERE src_entry_id = ? AND dst_lang = 'en'`)
        .all(yozhik.id) as Array<{ dst_display: string; confidence: number }>;
      expect(yozhikEnLinks.length).toBeGreaterThan(0);
      expect(yozhikEnLinks[0].confidence).toBe(0.75);
      expect(yozhikEnLinks.map((l) => l.dst_display)).toContain('little hedgehog');

      // Check FTS5 search across pinyin, gloss, and bridge text
      const ftsPinyin = db
        .query(`SELECT rowid FROM entries_fts WHERE entries_fts MATCH 'pingguo'`)
        .all() as Array<{ rowid: number }>;
      expect(ftsPinyin.length).toBe(1);
      expect(ftsPinyin[0].rowid).toBe(Number(pingguo.id));

      const ftsGloss = db
        .query(`SELECT rowid FROM entries_fts WHERE entries_fts MATCH 'hedgehog'`)
        .all() as Array<{ rowid: number }>;
      expect(ftsGloss.length).toBe(1);
      expect(ftsGloss[0].rowid).toBe(yozhik.id);

      // Check meta table
      const metaRows = db.query(`SELECT key, value FROM meta`).all() as Array<{
        key: string;
        value: string;
      }>;
      const meta = Object.fromEntries(metaRows.map((r) => [r.key, r.value]));
      expect(meta.entries_total).toBe('7');
      expect(meta.entries_ru).toBe('2');
      expect(meta.entries_zh).toBe('4');
      expect(meta.entries_en).toBe('1');
      expect(meta.built_at).toBeTruthy();
    } finally {
      db.close();
    }
  });

  test('supports --limit flag for subset builds', async () => {
    const limitedDbPath = join(tempDir, 'limited.sqlite');
    const stats = await buildDatabase({
      rawDir,
      outPath: limitedDbPath,
      limit: 1,
      quiet: true,
    });

    expect(existsSync(limitedDbPath)).toBe(true);
    expect(stats.entriesRu).toBe(1);
    expect(stats.entriesEn).toBe(1);
    expect(stats.entriesZh).toBeGreaterThanOrEqual(1);
  });
});
