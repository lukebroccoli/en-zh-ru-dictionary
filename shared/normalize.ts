import type { NormalizedPos } from './types';

const TONE_MARKS: Record<string, [string, string, string, string, string]> = {
  a: ['ā', 'á', 'ǎ', 'à', 'a'],
  e: ['ē', 'é', 'ě', 'è', 'e'],
  i: ['ī', 'í', 'ǐ', 'ì', 'i'],
  o: ['ō', 'ó', 'ǒ', 'ò', 'o'],
  u: ['ū', 'ú', 'ǔ', 'ù', 'u'],
  ü: ['ǖ', 'ǘ', 'ǚ', 'ǜ', 'ü'],
  A: ['Ā', 'Á', 'Ǎ', 'À', 'A'],
  E: ['Ē', 'É', 'Ě', 'È', 'E'],
  I: ['Ī', 'Í', 'Ǐ', 'Ì', 'I'],
  O: ['Ō', 'Ó', 'Ǒ', 'Ò', 'O'],
  U: ['Ū', 'Ú', 'Ǔ', 'Ù', 'U'],
  Ü: ['Ǖ', 'Ǘ', 'Ǚ', 'Ǜ', 'Ü'],
};

const TONE_STRIP_MAP: Record<string, string> = {
  ā: 'a', á: 'a', ǎ: 'a', à: 'a',
  ē: 'e', é: 'e', ě: 'e', è: 'e',
  ī: 'i', í: 'i', ǐ: 'i', ì: 'i',
  ō: 'o', ó: 'o', ǒ: 'o', ò: 'o',
  ū: 'u', ú: 'u', ǔ: 'u', ù: 'u',
  ǖ: 'v', ǘ: 'v', ǚ: 'v', ǜ: 'v', ü: 'v',
};

/**
 * Normalizes a headword for exact/prefix indexing and lookup:
 * - trims and lowercases
 * - removes Russian combining acute stress marks (\u0301) and \u0300
 * - maps ё -> е for forgiving Russian lookup
 */
export function normalizeHeadword(word: string): string {
  return word
    .trim()
    .normalize('NFD')
    .replace(/[\u0300\u0301]/g, '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/ё/g, 'е');
}

/**
 * Strips Russian stress marks while preserving ё and original casing.
 */
export function stripRussianStress(word: string): string {
  return word
    .normalize('NFD')
    .replace(/[\u0300\u0301]/g, '')
    .normalize('NFC');
}

/**
 * Converts a single numbered pinyin syllable (e.g. "zhong1", "lv4", "nu:3")
 * to tone-marked pinyin (e.g. "zhōng", "lǜ", "nǚ").
 */
export function convertPinyinSyllable(syllable: string): string {
  const clean = syllable.replace(/u:/gi, (m) => (m[0] === 'U' ? 'Ü' : 'ü')).replace(/v/g, 'ü').replace(/V/g, 'Ü');
  const match = /^([a-zA-ZüÜ]+)([1-5])$/.exec(clean);
  if (!match) return clean;

  const base = match[1];
  const tone = Number(match[2]) - 1;
  if (tone === 4) return base; // neutral tone 5

  // Standard pinyin tone placement rules:
  // 1. a or e always takes the tone
  // 2. ou -> o takes the tone
  // 3. otherwise last vowel takes the tone
  const lower = base.toLowerCase();
  let idx = lower.indexOf('a');
  if (idx === -1) idx = lower.indexOf('e');
  if (idx === -1) {
    const ouIdx = lower.indexOf('ou');
    if (ouIdx !== -1) idx = ouIdx;
  }
  if (idx === -1) {
    for (let i = lower.length - 1; i >= 0; i--) {
      if ('aeiouü'.includes(lower[i])) {
        idx = i;
        break;
      }
    }
  }
  if (idx === -1) return base;

  const ch = base[idx];
  const mapped = TONE_MARKS[ch]?.[tone];
  if (!mapped) return base;
  return base.slice(0, idx) + mapped + base.slice(idx + 1);
}

/**
 * Converts a numbered pinyin string (e.g. "ni3 hao3" or "Zhong1 guo2")
 * into tone-marked pinyin ("nǐ hǎo", "Zhōng guó").
 */
export function numberedPinyinToMarked(input: string): string {
  return input
    .trim()
    .split(/\s+/)
    .map((tok) => convertPinyinSyllable(tok))
    .join(' ');
}

/**
 * Produces a lowercase toneless searchable pinyin string with both space-separated
 * and concatenated forms (e.g. "ni hao nihao") or single normalized string.
 */
export function normalizePinyinPlain(input: string): string {
  const lower = input
    .trim()
    .toLowerCase()
    .replace(/u:/g, 'v')
    .replace(/[1-5]/g, '')
    .replace(/[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜü]/g, (ch) => TONE_STRIP_MAP[ch] ?? ch)
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!lower) return '';
  const compact = lower.replace(/\s+/g, '');
  return compact === lower ? lower : `${lower} ${compact}`;
}

export function detectScript(query: string): 'cyrillic' | 'hanzi' | 'latin' | 'mixed' {
  const hasCyr = /[\u0400-\u04FF]/.test(query);
  const hasHan = /[\u3400-\u9FFF\uF900-\uFAFF]/.test(query);
  const hasLat = /[a-zA-Z]/.test(query);
  const count = Number(hasCyr) + Number(hasHan) + Number(hasLat);
  if (count > 1) return 'mixed';
  if (hasCyr) return 'cyrillic';
  if (hasHan) return 'hanzi';
  return 'latin';
}

export function normalizePos(rawPos: string | undefined): NormalizedPos {
  const p = (rawPos ?? '').toLowerCase().trim();
  if (p === 'noun' || p === 'proverb') return 'noun';
  if (p === 'verb') return 'verb';
  if (p === 'adj' || p === 'adjective') return 'adj';
  if (p === 'adv' || p === 'adverb') return 'adv';
  if (p === 'pron' || p === 'pronoun') return 'pron';
  if (p === 'prep' || p === 'preposition' || p === 'postp') return 'prep';
  if (p === 'conj' || p === 'conjunction') return 'conj';
  if (p === 'particle' || p === 'part') return 'part';
  if (p === 'intj' || p === 'interj' || p === 'interjection') return 'interj';
  if (p === 'num' || p === 'numeral') return 'num';
  if (p === 'phrase' || p === 'idiom' || p === 'prep_phrase') return 'phrase';
  if (p === 'character') return 'character';
  if (p === 'name' || p === 'proper noun') return 'name';
  return 'other';
}
