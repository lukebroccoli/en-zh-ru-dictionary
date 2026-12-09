import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { normalizeHeadword, normalizePinyinPlain } from '../shared/normalize';
import type {
  BrowseResponse,
  EntryDetail,
  SearchResponse,
  StatsResponse,
} from '../shared/types';
import { createApp, type DictionaryApp } from './index';

interface SeedEntry {
  id: number;
  lang: 'ru' | 'en' | 'zh';
  headword: string;
  displayHeadword: string;
  altScript?: string | null;
  pos: string;
  pinyin?: string | null;
  ipa?: string | null;
  etymology?: string | null;
  senses: Array<{
    glosses: string[];
    tags?: string[];
    examples?: Array<{ text: string; translation?: string }>;
  }>;
  forms?: Array<{ form: string; tags: string[] }>;
  relations?: { synonyms?: string[]; related?: string[] };
  previewGloss: string;
  bridgePreview?: { ru?: string[]; en?: string[]; zh?: string[] };
  bridgeText?: string;
  source: string;
  rankScore: number;
}

interface SeedLink {
  srcEntryId: number;
  srcLang: 'ru' | 'en' | 'zh';
  dstLang: 'ru' | 'en' | 'zh';
  dstWord: string;
  dstDisplay: string;
  dstRoman?: string | null;
  senseHint?: string | null;
  confidence: number;
}

const SEED_ENTRIES: SeedEntry[] = [
  {
    id: 1,
    lang: 'ru',
    headword: 'собака',
    displayHeadword: 'соба́ка',
    pos: 'noun',
    ipa: '[sɐˈbakə]',
    etymology: 'Possibly from an Iranian language.',
    senses: [
      {
        glosses: ['dog', 'canine'],
        tags: ['animate', 'feminine'],
        examples: [{ text: 'У меня есть собака.', translation: 'I have a dog.' }],
      },
    ],
    forms: [
      { form: 'соба́ки', tags: ['genitive', 'singular'] },
      { form: 'соба́ку', tags: ['accusative', 'singular'] },
    ],
    relations: { synonyms: ['пёс'] },
    previewGloss: 'dog; canine',
    bridgePreview: { en: ['dog'], zh: ['狗'] },
    bridgeText: 'dog 狗 gou',
    source: 'kaikki-ru',
    rankScore: 95,
  },
  {
    id: 2,
    lang: 'ru',
    headword: 'ёжик',
    displayHeadword: 'ёжик',
    pos: 'noun',
    ipa: '[ˈjɵʐɨk]',
    senses: [
      {
        glosses: ['hedgehog', 'diminutive of ёж'],
        examples: [{ text: 'Ёжик в тумане.', translation: 'Hedgehog in the fog.' }],
      },
    ],
    previewGloss: 'hedgehog',
    bridgePreview: { en: ['hedgehog'], zh: ['刺猬'] },
    bridgeText: 'hedgehog 刺猬 ciwei',
    source: 'kaikki-ru',
    rankScore: 72,
  },
  {
    id: 3,
    lang: 'en',
    headword: 'dog',
    displayHeadword: 'dog',
    pos: 'noun',
    ipa: '/dɒɡ/',
    senses: [
      {
        glosses: ['domesticated canine mammal', 'hound'],
        examples: [{ text: 'The dog barked at the mailman.' }],
      },
    ],
    forms: [{ form: 'dogs', tags: ['plural'] }],
    relations: { synonyms: ['hound', 'canine'] },
    previewGloss: 'domesticated canine mammal',
    bridgePreview: { ru: ['собака'], zh: ['狗'] },
    bridgeText: 'собака 狗 gou',
    source: 'kaikki-en',
    rankScore: 100,
  },
  {
    id: 4,
    lang: 'en',
    headword: 'dictionary',
    displayHeadword: 'dictionary',
    pos: 'noun',
    ipa: '/ˈdɪkʃəˌnɛɹi/',
    senses: [
      {
        glosses: ['reference book of words and definitions', 'lexicon'],
      },
    ],
    previewGloss: 'reference book of words and definitions',
    bridgePreview: { ru: ['словарь'], zh: ['字典', '词典'] },
    bridgeText: 'словарь 字典 词典 zidian cidian',
    source: 'kaikki-en',
    rankScore: 90,
  },
  {
    id: 5,
    lang: 'zh',
    headword: '狗',
    displayHeadword: '狗',
    altScript: '狗',
    pos: 'noun',
    pinyin: 'gǒu',
    senses: [
      {
        glosses: ['dog', 'canine'],
        examples: [{ text: '这是一只狗。', translation: 'This is a dog.' }],
      },
    ],
    previewGloss: 'dog',
    bridgePreview: { en: ['dog'], ru: ['собака'] },
    bridgeText: 'dog собака',
    source: 'cc-cedict',
    rankScore: 98,
  },
  {
    id: 6,
    lang: 'zh',
    headword: '字典',
    displayHeadword: '字典',
    altScript: '字典',
    pos: 'noun',
    pinyin: 'zì diǎn',
    senses: [
      {
        glosses: ['character dictionary', 'dictionary'],
        examples: [{ text: '我在查字典。', translation: 'I am looking it up in the dictionary.' }],
      },
    ],
    previewGloss: 'character dictionary',
    bridgePreview: { en: ['dictionary'], ru: ['словарь'] },
    bridgeText: 'dictionary словарь',
    source: 'cc-cedict',
    rankScore: 92,
  },
  {
    id: 7,
    lang: 'zh',
    headword: '词典',
    displayHeadword: '词典',
    altScript: '詞典',
    pos: 'noun',
    pinyin: 'cí diǎn',
    senses: [
      {
        glosses: ['dictionary of words and phrases', 'lexicon'],
      },
    ],
    previewGloss: 'dictionary of words and phrases',
    bridgePreview: { en: ['dictionary'], ru: ['словарь'] },
    bridgeText: 'dictionary словарь',
    source: 'cc-cedict',
    rankScore: 88,
  },
  {
    id: 8,
    lang: 'zh',
    headword: '字',
    displayHeadword: '字',
    altScript: '字',
    pos: 'character',
    pinyin: 'zì',
    senses: [{ glosses: ['character', 'letter', 'word'] }],
    previewGloss: 'character; letter',
    source: 'cc-cedict',
    rankScore: 85,
  },
  {
    id: 9,
    lang: 'zh',
    headword: '典',
    displayHeadword: '典',
    altScript: '典',
    pos: 'character',
    pinyin: 'diǎn',
    senses: [{ glosses: ['canon', 'law', 'standard work'] }],
    previewGloss: 'canon; standard work',
    source: 'cc-cedict',
    rankScore: 80,
  },
  {
    id: 10,
    lang: 'en',
    headword: 'dogged',
    displayHeadword: 'dogged',
    pos: 'adj',
    ipa: '/ˈdɒɡɪd/',
    senses: [{ glosses: ['persistent in effort', 'tenacious'] }],
    previewGloss: 'persistent in effort',
    source: 'kaikki-en',
    rankScore: 40,
  },
];

const SEED_LINKS: SeedLink[] = [
  {
    srcEntryId: 1,
    srcLang: 'ru',
    dstLang: 'en',
    dstWord: 'dog',
    dstDisplay: 'dog',
    confidence: 1.0,
  },
  {
    srcEntryId: 1,
    srcLang: 'ru',
    dstLang: 'zh',
    dstWord: '狗',
    dstDisplay: '狗',
    dstRoman: 'gǒu',
    confidence: 0.95,
  },
  {
    srcEntryId: 3,
    srcLang: 'en',
    dstLang: 'ru',
    dstWord: 'собака',
    dstDisplay: 'соба́ка',
    confidence: 1.0,
  },
  {
    srcEntryId: 3,
    srcLang: 'en',
    dstLang: 'zh',
    dstWord: '狗',
    dstDisplay: '狗',
    dstRoman: 'gǒu',
    confidence: 1.0,
  },
  {
    srcEntryId: 6,
    srcLang: 'zh',
    dstLang: 'en',
    dstWord: 'dictionary',
    dstDisplay: 'dictionary',
    confidence: 1.0,
  },
  {
    srcEntryId: 6,
    srcLang: 'zh',
    dstLang: 'ru',
    dstWord: 'словарь',
    dstDisplay: 'слова́рь',
    confidence: 0.9,
  },
];

function createSeededDictDb(dbPath: string): void {
  const schemaPath = resolve(import.meta.dir, '../shared/schema.sql');
  const schemaSql = readFileSync(schemaPath, 'utf8');
  const db = new Database(dbPath, { create: true });
  db.exec(schemaSql);

  db.query('INSERT INTO meta (key, value) VALUES (?, ?)').run(
    'built_at',
    '2026-12-09T00:00:00.000Z',
  );

  const insertEntry = db.query(`
    INSERT INTO entries (
      id, lang, headword, headword_norm, display_headword, alt_script,
      pos, pinyin, pinyin_plain, ipa, etymology, senses_json, forms_json,
      relations_json, preview_gloss, bridge_preview_json, source, rank_score
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertFts = db.query(`
    INSERT INTO entries_fts (rowid, headword, alt_script, pinyin_plain, gloss_text, bridge_text)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  for (const e of SEED_ENTRIES) {
    const headwordNorm = normalizeHeadword(e.headword);
    const pinyinPlain = e.pinyin ? normalizePinyinPlain(e.pinyin) : null;
    const glossText = e.senses.flatMap((s) => s.glosses).join(' ');

    insertEntry.run(
      e.id,
      e.lang,
      e.headword,
      headwordNorm,
      e.displayHeadword,
      e.altScript ?? null,
      e.pos,
      e.pinyin ?? null,
      pinyinPlain,
      e.ipa ?? null,
      e.etymology ?? null,
      JSON.stringify(e.senses),
      e.forms ? JSON.stringify(e.forms) : null,
      e.relations ? JSON.stringify(e.relations) : null,
      e.previewGloss,
      e.bridgePreview ? JSON.stringify(e.bridgePreview) : null,
      e.source,
      e.rankScore,
    );

    insertFts.run(
      e.id,
      `${e.headword} ${headwordNorm}`,
      e.altScript ?? '',
      pinyinPlain ?? '',
      glossText,
      e.bridgeText ?? '',
    );
  }

  const insertLink = db.query(`
    INSERT INTO links (
      src_entry_id, src_lang, dst_lang, dst_word, dst_display, dst_roman, sense_hint, confidence
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const l of SEED_LINKS) {
    insertLink.run(
      l.srcEntryId,
      l.srcLang,
      l.dstLang,
      l.dstWord,
      l.dstDisplay,
      l.dstRoman ?? null,
      l.senseHint ?? null,
      l.confidence,
    );
  }

  db.close();
}

describe('Trilingual Dictionary Server', () => {
  let tmpDir: string;
  let dictDbPath: string;
  let userDbPath: string;
  let staticDir: string;
  let app: DictionaryApp;

  beforeAll(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'dict-server-test-'));
    dictDbPath = join(tmpDir, 'dictionary.sqlite');
    userDbPath = join(tmpDir, 'user.sqlite');
    staticDir = join(tmpDir, 'dist');

    createSeededDictDb(dictDbPath);

    const { mkdirSync } = require('node:fs');
    mkdirSync(staticDir, { recursive: true });
    writeFileSync(join(staticDir, 'index.html'), '<!doctype html><title>Dict</title>');
    writeFileSync(join(staticDir, 'app.js'), 'console.log("ok");');

    app = createApp({ dictDbPath, userDbPath, staticDir });
  });

  afterAll(() => {
    app.close();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  test('GET /api/stats returns language counts, links, size, and builtAt', async () => {
    const res = await app.fetch(new Request('http://localhost/api/stats'));
    expect(res.status).toBe(200);
    const data = (await res.json()) as StatsResponse;
    expect(data.entries.total).toBe(10);
    expect(data.entries.ru).toBe(2);
    expect(data.entries.en).toBe(3);
    expect(data.entries.zh).toBe(5);
    expect(data.links).toBe(6);
    expect(data.dbSizeBytes).toBeGreaterThan(0);
    expect(data.builtAt).toBe('2026-12-09T00:00:00.000Z');
  });

  test('Cyrillic search handles stressed input and ё/е normalization', async () => {
    // Stressed Russian input
    const res1 = await app.fetch(
      new Request(`http://localhost/api/search?q=${encodeURIComponent('соба́ка')}`),
    );
    expect(res1.status).toBe(200);
    const data1 = (await res1.json()) as SearchResponse;
    expect(data1.detectedScript).toBe('cyrillic');
    expect(data1.results[0]?.id).toBe(1);
    expect(data1.results[0]?.displayHeadword).toBe('соба́ка');

    // е -> ё forgiving lookup
    const res2 = await app.fetch(
      new Request(`http://localhost/api/search?q=${encodeURIComponent('ежик')}`),
    );
    const data2 = (await res2.json()) as SearchResponse;
    expect(data2.results[0]?.id).toBe(2);
    expect(data2.results[0]?.headword).toBe('ёжик');
  });

  test('Hanzi search handles Simplified and Traditional scripts', async () => {
    const simpRes = await app.fetch(
      new Request(`http://localhost/api/search?q=${encodeURIComponent('字典')}`),
    );
    const simpData = (await simpRes.json()) as SearchResponse;
    expect(simpData.detectedScript).toBe('hanzi');
    expect(simpData.results[0]?.id).toBe(6);

    // Traditional Chinese alt_script lookup
    const tradRes = await app.fetch(
      new Request(`http://localhost/api/search?q=${encodeURIComponent('詞典')}`),
    );
    const tradData = (await tradRes.json()) as SearchResponse;
    expect(tradData.detectedScript).toBe('hanzi');
    expect(tradData.results[0]?.id).toBe(7);
    expect(tradData.results[0]?.altScript).toBe('詞典');
  });

  test('Pinyin search handles toneless and numbered pinyin (zidian, zi4dian3)', async () => {
    const toneless = await app.fetch(new Request('http://localhost/api/search?q=zidian'));
    const tonelessData = (await toneless.json()) as SearchResponse;
    expect(tonelessData.detectedScript).toBe('latin');
    expect(tonelessData.results[0]?.id).toBe(6);
    expect(tonelessData.results[0]?.headword).toBe('字典');

    const numbered = await app.fetch(new Request('http://localhost/api/search?q=zi4dian3'));
    const numberedData = (await numbered.json()) as SearchResponse;
    expect(numberedData.results[0]?.id).toBe(6);
    expect(numberedData.results[0]?.headword).toBe('字典');
  });

  test('Prefix and FTS5 English gloss search rank exact > prefix > FTS', async () => {
    const res = await app.fetch(new Request('http://localhost/api/search?q=dog'));
    const data = (await res.json()) as SearchResponse;
    // Exact "dog" (id 3) first, prefix "dogged" (id 10) second, FTS gloss matches (собака, 狗) after
    expect(data.results[0]?.id).toBe(3);
    expect(data.results[1]?.id).toBe(10);
    const ids = data.results.map((r) => r.id);
    expect(ids).toContain(1);
    expect(ids).toContain(5);

    // FTS gloss search for "hedgehog" finds Russian ёжик
    const glossRes = await app.fetch(new Request('http://localhost/api/search?q=hedgehog'));
    const glossData = (await glossRes.json()) as SearchResponse;
    expect(glossData.results[0]?.id).toBe(2);
    expect(glossData.results[0]?.headword).toBe('ёжик');

    // Lang and pos filter
    const filtered = await app.fetch(
      new Request('http://localhost/api/search?q=dog&lang=en&pos=adj'),
    );
    const filteredData = (await filtered.json()) as SearchResponse;
    expect(filteredData.results.map((r) => r.id)).toEqual([10]);
  });

  test('GET /api/entry/:id hydrates senses, forms, relations, links with targetEntryId, and Hanzi charBreakdown', async () => {
    // Russian entry with resolved EN + ZH links
    const ruRes = await app.fetch(new Request('http://localhost/api/entry/1'));
    expect(ruRes.status).toBe(200);
    const ruEntry = (await ruRes.json()) as EntryDetail;
    expect(ruEntry.displayHeadword).toBe('соба́ка');
    expect(ruEntry.senses[0]?.glosses).toContain('dog');
    expect(ruEntry.forms).toHaveLength(2);
    expect(ruEntry.relations.synonyms).toEqual(['пёс']);
    expect(ruEntry.links.en[0]?.targetEntryId).toBe(3);
    expect(ruEntry.links.zh[0]?.targetEntryId).toBe(5);
    expect(ruEntry.charBreakdown).toEqual([]);
    expect(ruEntry.bookmarked).toBe(false);

    // Chinese multi-char entry with charBreakdown
    const zhRes = await app.fetch(new Request('http://localhost/api/entry/6'));
    expect(zhRes.status).toBe(200);
    const zhEntry = (await zhRes.json()) as EntryDetail;
    expect(zhEntry.headword).toBe('字典');
    expect(zhEntry.links.en[0]?.targetEntryId).toBe(4);
    expect(zhEntry.links.ru[0]?.targetEntryId).toBeNull(); // словарь not in seed DB
    expect(zhEntry.charBreakdown).toEqual([
      { char: '字', pinyin: 'zì', gloss: 'character; letter', entryId: 8 },
      { char: '典', pinyin: 'diǎn', gloss: 'canon; standard work', entryId: 9 },
    ]);
  });

  test('GET /api/lookup resolves normalized headword and Traditional alt_script', async () => {
    const ruRes = await app.fetch(
      new Request(`http://localhost/api/lookup?lang=ru&word=${encodeURIComponent('ежик')}`),
    );
    expect(ruRes.status).toBe(200);
    const ruEntry = (await ruRes.json()) as EntryDetail;
    expect(ruEntry.id).toBe(2);

    const tradRes = await app.fetch(
      new Request(`http://localhost/api/lookup?lang=zh&word=${encodeURIComponent('詞典')}`),
    );
    expect(tradRes.status).toBe(200);
    const tradEntry = (await tradRes.json()) as EntryDetail;
    expect(tradEntry.id).toBe(7);
  });

  test('GET /api/browse supports popular, alpha (Latin/Cyrillic/Pinyin/Hanzi), pos, and random', async () => {
    // popular
    const popRes = await app.fetch(new Request('http://localhost/api/browse?lang=en&mode=popular'));
    const pop = (await popRes.json()) as BrowseResponse;
    expect(pop.results.map((r) => r.id)).toEqual([3, 4, 10]);

    // alpha (EN)
    const alphaEnRes = await app.fetch(
      new Request('http://localhost/api/browse?lang=en&mode=alpha&prefix=di'),
    );
    const alphaEn = (await alphaEnRes.json()) as BrowseResponse;
    expect(alphaEn.results.map((r) => r.id)).toEqual([4]);

    // alpha (ZH by Latin pinyin prefix)
    const alphaZhPyRes = await app.fetch(
      new Request('http://localhost/api/browse?lang=zh&mode=alpha&prefix=zi'),
    );
    const alphaZhPy = (await alphaZhPyRes.json()) as BrowseResponse;
    expect(alphaZhPy.results.map((r) => r.id)).toEqual([6, 8]);

    // alpha (ZH by Hanzi prefix)
    const alphaZhHzRes = await app.fetch(
      new Request(`http://localhost/api/browse?lang=zh&mode=alpha&prefix=${encodeURIComponent('字')}`),
    );
    const alphaZhHz = (await alphaZhHzRes.json()) as BrowseResponse;
    expect(alphaZhHz.results.map((r) => r.id)).toEqual([6, 8]);

    // pos
    const posRes = await app.fetch(
      new Request('http://localhost/api/browse?lang=zh&mode=pos&pos=character'),
    );
    const posData = (await posRes.json()) as BrowseResponse;
    expect(posData.results.map((r) => r.id)).toEqual([8, 9]);

    // random
    const randRes = await app.fetch(
      new Request('http://localhost/api/browse?lang=zh&mode=random&limit=3'),
    );
    const randData = (await randRes.json()) as BrowseResponse;
    expect(randData.results).toHaveLength(3);
    expect(randData.results.every((r) => r.lang === 'zh')).toBe(true);
  });

  test('Bookmarks & History CRUD and Anki TSV export work end-to-end', async () => {
    // Create bookmarks
    const bm1 = await app.fetch(
      new Request('http://localhost/api/bookmarks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entryId: 1,
          lang: 'ru',
          headword: 'собака',
          displayHeadword: 'соба́ка',
          previewGloss: 'dog; canine',
          note: 'feminine animate noun',
        }),
      }),
    );
    expect(bm1.status).toBe(201);

    const bm2 = await app.fetch(
      new Request('http://localhost/api/bookmarks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entryId: 6,
          lang: 'zh',
          headword: '字典',
          displayHeadword: '字典',
          pinyin: 'zì diǎn',
          previewGloss: 'character dictionary',
          note: 'HSK 3',
        }),
      }),
    );
    expect(bm2.status).toBe(201);

    // Entry detail now reflects bookmarked state + note
    const entry1Res = await app.fetch(new Request('http://localhost/api/entry/1'));
    const entry1 = (await entry1Res.json()) as EntryDetail;
    expect(entry1.bookmarked).toBe(true);
    expect(entry1.bookmarkNote).toBe('feminine animate noun');

    // List bookmarks
    const listBmRes = await app.fetch(new Request('http://localhost/api/bookmarks'));
    const listBm = (await listBmRes.json()) as { items: Array<{ entryId: number }> };
    expect(listBm.items).toHaveLength(2);

    // Export Anki TSV
    const ankiRes = await app.fetch(new Request('http://localhost/api/export/anki'));
    expect(ankiRes.status).toBe(200);
    expect(ankiRes.headers.get('content-type')).toContain('text/tab-separated-values');
    expect(ankiRes.headers.get('content-disposition')).toContain('trilingual-dictionary-anki.tsv');
    const tsv = await ankiRes.text();
    const lines = tsv.trim().split('\n');
    expect(lines[0]).toBe('#separator:tab');
    expect(lines[1]).toBe('#html:false');
    expect(lines[2]).toBe('Headword\tReading/IPA\tLanguage\tEnglish\tRussian\tChinese\tExample\tNote');
    expect(lines.length).toBe(5);
    expect(tsv).toContain('соба́ка');
    expect(tsv).toContain('feminine animate noun');
    expect(tsv).toContain('字典');
    expect(tsv).toContain('zì diǎn');

    // Delete bookmark
    const delBmRes = await app.fetch(new Request('http://localhost/api/bookmarks/1', { method: 'DELETE' }));
    expect(delBmRes.status).toBe(200);
    const afterDelRes = await app.fetch(new Request('http://localhost/api/bookmarks'));
    const afterDel = (await afterDelRes.json()) as { items: Array<{ entryId: number }> };
    expect(afterDel.items.map((i) => i.entryId)).toEqual([6]);

    // History CRUD + deduplication
    await app.fetch(
      new Request('http://localhost/api/history', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entryId: 1,
          lang: 'ru',
          headword: 'собака',
          displayHeadword: 'соба́ка',
          previewGloss: 'dog; canine',
        }),
      }),
    );
    await app.fetch(
      new Request('http://localhost/api/history', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entryId: 3,
          lang: 'en',
          headword: 'dog',
          displayHeadword: 'dog',
          previewGloss: 'domesticated canine mammal',
        }),
      }),
    );
    // Re-visit entry 1 — should deduplicate and move to top
    await app.fetch(
      new Request('http://localhost/api/history', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entryId: 1,
          lang: 'ru',
          headword: 'собака',
          displayHeadword: 'соба́ка',
          previewGloss: 'dog; canine',
        }),
      }),
    );

    const histRes = await app.fetch(new Request('http://localhost/api/history'));
    const hist = (await histRes.json()) as { items: Array<{ entryId: number }> };
    expect(hist.items).toHaveLength(2);
    expect(hist.items[0]?.entryId).toBe(1);
    expect(hist.items[1]?.entryId).toBe(3);

    // Clear history
    const clearRes = await app.fetch(new Request('http://localhost/api/history', { method: 'DELETE' }));
    expect(clearRes.status).toBe(200);
    const histAfterClear = (await (await app.fetch(new Request('http://localhost/api/history'))).json()) as {
      items: unknown[];
    };
    expect(histAfterClear.items).toHaveLength(0);
  });

  test('Static file serving and SPA fallback work, and missing dictionary.sqlite returns 503', async () => {
    const jsRes = await app.fetch(new Request('http://localhost/app.js'));
    expect(jsRes.status).toBe(200);
    expect(await jsRes.text()).toContain('console.log');

    const spaRes = await app.fetch(new Request('http://localhost/entry/123'));
    expect(spaRes.status).toBe(200);
    expect(await spaRes.text()).toContain('<title>Dict</title>');

    // App pointed at missing dict DB returns 503 JSON gracefully
    const missingApp = createApp({
      dictDbPath: join(tmpDir, 'does-not-exist.sqlite'),
      userDbPath: join(tmpDir, 'user2.sqlite'),
      staticDir,
    });
    try {
      const stats503 = await missingApp.fetch(new Request('http://localhost/api/stats'));
      expect(stats503.status).toBe(503);
      const body = (await stats503.json()) as { error: string };
      expect(body.error).toContain('build:db');
    } finally {
      missingApp.close();
    }
  });
});
