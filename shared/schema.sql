-- Authoritative SQLite schema for data/dictionary.sqlite

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS entries (
  id INTEGER PRIMARY KEY,
  lang TEXT NOT NULL CHECK(lang IN ('ru', 'en', 'zh')),
  headword TEXT NOT NULL,
  headword_norm TEXT NOT NULL,
  display_headword TEXT NOT NULL,
  alt_script TEXT,
  pos TEXT NOT NULL,
  pinyin TEXT,
  pinyin_plain TEXT,
  ipa TEXT,
  etymology TEXT,
  senses_json TEXT NOT NULL,
  forms_json TEXT,
  relations_json TEXT,
  preview_gloss TEXT NOT NULL DEFAULT '',
  bridge_preview_json TEXT,
  source TEXT NOT NULL,
  rank_score REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS links (
  id INTEGER PRIMARY KEY,
  src_entry_id INTEGER NOT NULL,
  src_lang TEXT NOT NULL CHECK(src_lang IN ('ru', 'en', 'zh')),
  dst_lang TEXT NOT NULL CHECK(dst_lang IN ('ru', 'en', 'zh')),
  dst_word TEXT NOT NULL,
  dst_display TEXT NOT NULL,
  dst_roman TEXT,
  sense_hint TEXT,
  confidence REAL NOT NULL DEFAULT 1.0
);

CREATE VIRTUAL TABLE IF NOT EXISTS entries_fts USING fts5(
  headword,
  alt_script,
  pinyin_plain,
  gloss_text,
  bridge_text,
  content='',
  tokenize='unicode61 remove_diacritics 2'
);

CREATE INDEX IF NOT EXISTS idx_entries_headword_norm_lang ON entries(headword_norm, lang);
CREATE INDEX IF NOT EXISTS idx_entries_alt_script ON entries(alt_script) WHERE alt_script IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_entries_pinyin_plain ON entries(pinyin_plain) WHERE pinyin_plain IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_entries_lang_rank ON entries(lang, rank_score DESC);
CREATE INDEX IF NOT EXISTS idx_entries_lang_pos_rank ON entries(lang, pos, rank_score DESC);
CREATE INDEX IF NOT EXISTS idx_entries_lang_headword_norm ON entries(lang, headword_norm);
CREATE INDEX IF NOT EXISTS idx_links_src_dst ON links(src_entry_id, dst_lang, confidence DESC);
CREATE INDEX IF NOT EXISTS idx_links_dst_word ON links(dst_lang, dst_word);
