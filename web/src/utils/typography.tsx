import type { ReactNode } from 'react';
import type { Lang } from '@shared/types';

export type ChineseScript = 'simplified' | 'traditional';

export interface LangMeta {
  code: Lang;
  shortLabel: string;
  nativeName: string;
  englishName: string;
  badgeClass: string;
  accentBorderClass: string;
  dotClass: string;
}

export const LANG_META: Record<Lang, LangMeta> = {
  ru: {
    code: 'ru',
    shortLabel: 'Рус',
    nativeName: 'Русский',
    englishName: 'Russian',
    badgeClass:
      'bg-indigo-50 text-indigo-700 ring-1 ring-inset ring-indigo-600/20 dark:bg-indigo-500/15 dark:text-indigo-300 dark:ring-indigo-400/25',
    accentBorderClass: 'border-indigo-500/30 dark:border-indigo-400/30',
    dotClass: 'bg-indigo-500 dark:bg-indigo-400',
  },
  en: {
    code: 'en',
    shortLabel: 'Eng',
    nativeName: 'English',
    englishName: 'English',
    badgeClass:
      'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/20 dark:bg-emerald-500/15 dark:text-emerald-300 dark:ring-emerald-400/25',
    accentBorderClass: 'border-emerald-500/30 dark:border-emerald-400/30',
    dotClass: 'bg-emerald-500 dark:bg-emerald-400',
  },
  zh: {
    code: 'zh',
    shortLabel: '中文',
    nativeName: '中文',
    englishName: 'Chinese',
    badgeClass:
      'bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-600/20 dark:bg-rose-500/15 dark:text-rose-300 dark:ring-rose-400/25',
    accentBorderClass: 'border-rose-500/30 dark:border-rose-400/30',
    dotClass: 'bg-rose-500 dark:bg-rose-400',
  },
};

export const POS_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'noun', label: 'Noun' },
  { value: 'verb', label: 'Verb' },
  { value: 'adj', label: 'Adj' },
  { value: 'adv', label: 'Adv' },
  { value: 'phrase', label: 'Phrase' },
  { value: 'pron', label: 'Pron' },
  { value: 'prep', label: 'Prep' },
  { value: 'conj', label: 'Conj' },
  { value: 'part', label: 'Part' },
  { value: 'interj', label: 'Interj' },
  { value: 'num', label: 'Num' },
  { value: 'character', label: 'Char' },
  { value: 'name', label: 'Name' },
];

export const POS_DISPLAY: Record<string, string> = {
  noun: 'noun',
  verb: 'verb',
  adj: 'adjective',
  adv: 'adverb',
  pron: 'pronoun',
  prep: 'preposition',
  conj: 'conjunction',
  part: 'particle',
  interj: 'interjection',
  num: 'numeral',
  phrase: 'phrase',
  character: 'character',
  name: 'proper noun',
  other: 'other',
};

export const RU_ALPHABET = [
  'А', 'Б', 'В', 'Г', 'Д', 'Е', 'Ж', 'З', 'И', 'Й', 'К',
  'Л', 'М', 'Н', 'О', 'П', 'Р', 'С', 'Т', 'У', 'Ф', 'Х',
  'Ц', 'Ч', 'Ш', 'Щ', 'Э', 'Ю', 'Я',
] as const;

export const LATIN_ALPHABET = [
  'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M',
  'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z',
] as const;

/**
 * Highlights Russian stressed vowels (a letter followed by combining acute \u0301
 * or combining grave \u0300) in warm terracotta/amber so stress jumps off the page.
 */
export function renderStressedRussian(text: string): ReactNode {
  if (!text) return text;
  const regex = /([^\u0300\u0301][\u0301\u0300]+)/g;
  if (!regex.test(text)) {
    return text;
  }
  regex.lastIndex = 0;

  const parts: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    parts.push(
      <span key={key++} className="ru-stress">
        {match[1]}
      </span>,
    );
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }

  return parts;
}

const TONE_1_RE = /[āēīōūǖĀĒĪŌŪǕ]/;
const TONE_2_RE = /[áéíóúǘÁÉÍÓÚǗ]/;
const TONE_3_RE = /[ǎěǐǒǔǚǍĚǏǑǓǙ]/;
const TONE_4_RE = /[àèìòùǜÀÈÌÒÙǛ]/;

function detectPinyinTone(syllable: string): 1 | 2 | 3 | 4 | 5 {
  if (TONE_1_RE.test(syllable)) return 1;
  if (TONE_2_RE.test(syllable)) return 2;
  if (TONE_3_RE.test(syllable)) return 3;
  if (TONE_4_RE.test(syllable)) return 4;
  return 5;
}

const TONE_COLOR_CLASSES: Record<1 | 2 | 3 | 4 | 5, string> = {
  1: 'text-rose-600 dark:text-rose-400',
  2: 'text-amber-600 dark:text-amber-400',
  3: 'text-emerald-600 dark:text-emerald-400',
  4: 'text-sky-600 dark:text-sky-400',
  5: 'text-stone-500 dark:text-stone-400',
};

/**
 * Renders Pinyin with optional subtle tone coloring per syllable.
 */
export function renderPinyin(pinyin: string, colored: boolean): ReactNode {
  if (!pinyin) return null;
  if (!colored) return pinyin;

  const tokens = pinyin.split(/(\s+|[,;/·])/);
  return tokens.map((token, idx) => {
    if (!token || /^[\s,;/·]+$/.test(token)) {
      return <span key={idx}>{token}</span>;
    }
    const tone = detectPinyinTone(token);
    return (
      <span key={idx} className={TONE_COLOR_CLASSES[tone]}>
        {token}
      </span>
    );
  });
}

/**
 * Picks primary and secondary Hanzi according to the Simplified/Traditional toggle.
 * Entries store Simplified in `displayHeadword` / `headword` and Traditional in `altScript`
 * (when distinct).
 */
export function getChineseDisplay(
  displayHeadword: string,
  altScript: string | null,
  script: ChineseScript,
): { primary: string; secondary: string | null } {
  const hasDistinctAlt = Boolean(altScript && altScript !== displayHeadword);
  if (script === 'traditional' && hasDistinctAlt && altScript) {
    return { primary: altScript, secondary: displayHeadword };
  }
  return {
    primary: displayHeadword,
    secondary: hasDistinctAlt ? altScript : null,
  };
}

/**
 * Renders a headword with language-appropriate typography (stressed Russian or Hanzi font).
 */
export function renderHeadword(
  lang: Lang,
  displayHeadword: string,
  altScript: string | null,
  zhScript: ChineseScript,
): ReactNode {
  if (lang === 'ru') {
    return renderStressedRussian(displayHeadword);
  }
  if (lang === 'zh') {
    const { primary } = getChineseDisplay(displayHeadword, altScript, zhScript);
    return <span className="font-zh">{primary}</span>;
  }
  return displayHeadword;
}

export function formatNumber(n: number): string {
  return new Intl.NumberFormat('en-US').format(n);
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx++;
  }
  return `${value.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export function formatRelativeTime(iso: string): string {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - parsed) / 1000));
  if (diffSec < 45) return 'just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 86400 * 7) return `${Math.floor(diffSec / 86400)}d ago`;
  return new Date(parsed).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function getOtherLangs(lang: Lang): [Lang, Lang] {
  switch (lang) {
    case 'ru':
      return ['en', 'zh'];
    case 'en':
      return ['ru', 'zh'];
    case 'zh':
      return ['ru', 'en'];
  }
}
