export type Lang = 'ru' | 'en' | 'zh';

export type NormalizedPos =
  | 'noun'
  | 'verb'
  | 'adj'
  | 'adv'
  | 'pron'
  | 'prep'
  | 'conj'
  | 'part'
  | 'interj'
  | 'num'
  | 'phrase'
  | 'character'
  | 'name'
  | 'other';

export interface ExampleSentence {
  text: string;
  roman?: string;
  translation?: string;
  literal?: string;
}

export interface EntrySense {
  glosses: string[];
  tags?: string[];
  examples?: ExampleSentence[];
}

export interface InflectionForm {
  form: string;
  tags: string[];
  roman?: string;
}

export interface SemanticRelations {
  synonyms?: string[];
  antonyms?: string[];
  derived?: string[];
  related?: string[];
}

export interface TranslationLink {
  dstLang: Lang;
  dstWord: string;
  dstDisplay: string;
  dstRoman?: string | null;
  senseHint?: string | null;
  confidence: number;
  targetEntryId?: number | null;
}

export interface CharBreakdownItem {
  char: string;
  pinyin: string | null;
  gloss: string | null;
  entryId: number | null;
}

export interface BridgePreview {
  ru?: string[];
  en?: string[];
  zh?: string[];
}

export interface EntrySummary {
  id: number;
  lang: Lang;
  headword: string;
  displayHeadword: string;
  altScript: string | null;
  pos: string;
  pinyin: string | null;
  ipa: string | null;
  previewGloss: string;
  rankScore: number;
  bridgePreview: BridgePreview;
}

export interface EntryDetail {
  id: number;
  lang: Lang;
  headword: string;
  displayHeadword: string;
  altScript: string | null;
  pos: string;
  pinyin: string | null;
  pinyinPlain: string | null;
  ipa: string | null;
  etymology: string | null;
  senses: EntrySense[];
  forms: InflectionForm[];
  relations: SemanticRelations;
  source: string;
  rankScore: number;
  links: {
    ru: TranslationLink[];
    en: TranslationLink[];
    zh: TranslationLink[];
  };
  charBreakdown: CharBreakdownItem[];
  bookmarked: boolean;
  bookmarkNote?: string | null;
}

export interface SearchResponse {
  query: string;
  detectedScript: 'cyrillic' | 'hanzi' | 'latin' | 'mixed';
  total: number;
  results: EntrySummary[];
}

export type BrowseMode = 'popular' | 'alpha' | 'pos' | 'random';

export interface BrowseResponse {
  lang: Lang;
  mode: BrowseMode;
  prefix?: string;
  pos?: string;
  results: EntrySummary[];
  hasMore: boolean;
}

export interface StatsResponse {
  entries: {
    total: number;
    ru: number;
    en: number;
    zh: number;
  };
  links: number;
  dbSizeBytes: number;
  builtAt: string | null;
}

export interface BookmarkItem {
  entryId: number;
  lang: Lang;
  headword: string;
  displayHeadword: string;
  pinyin: string | null;
  previewGloss: string;
  note: string;
  createdAt: string;
}

export interface HistoryItem {
  id: number;
  entryId: number;
  lang: Lang;
  headword: string;
  displayHeadword: string;
  pinyin: string | null;
  previewGloss: string;
  visitedAt: string;
}

export type TranslateSourceLang = 'auto' | Lang;

export interface TranslateRequest {
  text: string;
  sourceLang: TranslateSourceLang;
  targetLang: Lang;
  model?: string;
}

export interface TranslateResponse {
  sourceText: string;
  translation: string;
  transliteration: string | null;
  sourceTransliteration: string | null;
  detectedLang: Lang;
  targetLang: Lang;
  model: string;
  engine: 'ollama' | 'dictionary' | 'identity';
  cached: boolean;
  dictionaryEntry: EntryDetail | null;
}

export interface TranslateModelsResponse {
  available: boolean;
  defaultModel: string | null;
  models: string[];
}
