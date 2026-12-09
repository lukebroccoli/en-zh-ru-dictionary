import { useEffect, useRef } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import type { BrowseMode, EntrySummary, Lang } from '@shared/types';
import {
  type ChineseScript,
  LANG_META,
  LATIN_ALPHABET,
  POS_OPTIONS,
  RU_ALPHABET,
  formatNumber,
  getOtherLangs,
  renderHeadword,
  renderPinyin,
  renderStressedRussian,
} from '../utils/typography';

interface SidebarListProps {
  mode: 'search' | 'browse';
  // Search state
  query: string;
  detectedScript: 'cyrillic' | 'hanzi' | 'latin' | 'mixed' | null;
  searchTotal: number;
  // Browse state
  browseLang: Lang;
  onBrowseLangChange: (lang: Lang) => void;
  browseMode: BrowseMode;
  onBrowseModeChange: (mode: BrowseMode) => void;
  browsePrefix: string;
  onBrowsePrefixChange: (prefix: string) => void;
  browsePos: string;
  onBrowsePosChange: (pos: string) => void;
  onRefreshRandom: () => void;
  // Shared list state
  items: EntrySummary[];
  selectedId: number | null;
  onSelectEntry: (entry: EntrySummary) => void;
  loading: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  onLoadMore: () => void;
  error: string | null;
  zhScript: ChineseScript;
  toneColors: boolean;
}

const SCRIPT_LABELS: Record<'cyrillic' | 'hanzi' | 'latin' | 'mixed', string> = {
  cyrillic: 'Cyrillic',
  hanzi: 'Hanzi',
  latin: 'Latin / Pinyin',
  mixed: 'Mixed',
};

const BROWSE_MODES: ReadonlyArray<{ value: BrowseMode; label: string }> = [
  { value: 'popular', label: 'Popular' },
  { value: 'alpha', label: 'A–Z' },
  { value: 'pos', label: 'By POS' },
  { value: 'random', label: 'Random' },
];

export function SidebarList({
  mode,
  query,
  detectedScript,
  searchTotal,
  browseLang,
  onBrowseLangChange,
  browseMode,
  onBrowseModeChange,
  browsePrefix,
  onBrowsePrefixChange,
  browsePos,
  onBrowsePosChange,
  onRefreshRandom,
  items,
  selectedId,
  onSelectEntry,
  loading,
  loadingMore,
  hasMore,
  onLoadMore,
  error,
  zhScript,
  toneColors,
}: SidebarListProps) {
  const activeCardRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (activeCardRef.current) {
      activeCardRef.current.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [selectedId]);

  const alphabet = browseLang === 'ru' ? RU_ALPHABET : LATIN_ALPHABET;

  return (
    <aside className="flex w-[320px] shrink-0 flex-col border-r border-stone-200/80 bg-[#f6f6f4] lg:w-[350px] dark:border-stone-800/80 dark:bg-[#141518]">
      {/* Mode Header */}
      {mode === 'search' ? (
        <div className="flex items-center justify-between border-b border-stone-200/70 px-3.5 py-2.5 dark:border-stone-800/70">
          <div className="flex items-center gap-2">
            {detectedScript && (
              <span className="rounded-md bg-stone-200/80 px-1.5 py-0.5 text-[11px] font-medium text-stone-600 dark:bg-stone-800 dark:text-stone-300">
                {SCRIPT_LABELS[detectedScript]}
              </span>
            )}
            <span className="text-[12px] text-stone-500 dark:text-stone-400">
              {loading ? 'Searching…' : `${formatNumber(searchTotal)} ${searchTotal === 1 ? 'result' : 'results'}`}
            </span>
          </div>
          <span className="text-[11px] text-stone-400 dark:text-stone-500">↑ ↓</span>
        </div>
      ) : (
        <div className="flex flex-col gap-2.5 border-b border-stone-200/70 p-3 dark:border-stone-800/70">
          {/* Language Tabs */}
          <div className="grid grid-cols-3 gap-1 rounded-lg bg-stone-200/70 p-0.5 dark:bg-stone-800/80">
            {(['ru', 'en', 'zh'] as const).map((lang) => {
              const active = browseLang === lang;
              const meta = LANG_META[lang];
              return (
                <button
                  key={lang}
                  type="button"
                  onClick={() => onBrowseLangChange(lang)}
                  className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-[12px] font-medium transition-all ${
                    active
                      ? 'bg-white text-stone-900 shadow-xs dark:bg-stone-700 dark:text-stone-50'
                      : 'text-stone-600 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-200'
                  }`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`} />
                  <span className={lang === 'zh' ? 'font-zh' : ''}>{meta.nativeName}</span>
                </button>
              );
            })}
          </div>

          {/* Sub-mode Pills */}
          <div className="flex items-center gap-1">
            {BROWSE_MODES.map((m) => {
              const active = browseMode === m.value;
              const label = m.value === 'alpha' ? (browseLang === 'ru' ? 'А–Я' : 'A–Z') : m.label;
              return (
                <button
                  key={m.value}
                  type="button"
                  onClick={() => onBrowseModeChange(m.value)}
                  className={`flex-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                    active
                      ? 'bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-900'
                      : 'text-stone-600 hover:bg-stone-200/70 dark:text-stone-400 dark:hover:bg-stone-800'
                  }`}
                >
                  {label}
                </button>
              );
            })}
            {browseMode === 'random' && (
              <button
                type="button"
                onClick={onRefreshRandom}
                title="Shuffle list"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-stone-500 transition-colors hover:bg-stone-200/80 hover:text-stone-900 dark:text-stone-400 dark:hover:bg-stone-800 dark:hover:text-stone-100"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
            )}
          </div>

          {/* Interactive Alphabet Strip */}
          {browseMode === 'alpha' && (
            <div className="flex flex-wrap gap-0.5 pt-0.5">
              <button
                type="button"
                onClick={() => onBrowsePrefixChange('')}
                className={`h-6 rounded px-1.5 text-[11px] font-medium transition-colors ${
                  browsePrefix === ''
                    ? 'bg-indigo-600 text-white dark:bg-indigo-500'
                    : 'text-stone-500 hover:bg-stone-200/80 dark:text-stone-400 dark:hover:bg-stone-800'
                }`}
              >
                All
              </button>
              {alphabet.map((letter) => {
                const active = browsePrefix.toUpperCase() === letter;
                return (
                  <button
                    key={letter}
                    type="button"
                    onClick={() => onBrowsePrefixChange(active ? '' : letter.toLowerCase())}
                    className={`flex h-6 w-6 items-center justify-center rounded text-[11px] font-medium transition-colors ${
                      active
                        ? 'bg-indigo-600 text-white dark:bg-indigo-500'
                        : 'text-stone-600 hover:bg-stone-200/80 dark:text-stone-400 dark:hover:bg-stone-800'
                    }`}
                  >
                    {letter}
                  </button>
                );
              })}
            </div>
          )}

          {/* POS Filter Pills */}
          {browseMode === 'pos' && (
            <div className="flex flex-wrap gap-1 pt-0.5">
              <button
                type="button"
                onClick={() => onBrowsePosChange('')}
                className={`rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors ${
                  browsePos === ''
                    ? 'bg-indigo-600 text-white dark:bg-indigo-500'
                    : 'bg-stone-200/70 text-stone-600 hover:bg-stone-200 dark:bg-stone-800 dark:text-stone-400 dark:hover:bg-stone-700'
                }`}
              >
                All
              </button>
              {POS_OPTIONS.map((p) => {
                const active = browsePos === p.value;
                return (
                  <button
                    key={p.value}
                    type="button"
                    onClick={() => onBrowsePosChange(active ? '' : p.value)}
                    className={`rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors ${
                      active
                        ? 'bg-indigo-600 text-white dark:bg-indigo-500'
                        : 'bg-stone-200/70 text-stone-600 hover:bg-stone-200 dark:bg-stone-800 dark:text-stone-400 dark:hover:bg-stone-700'
                    }`}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Results List */}
      <div className="flex-1 overflow-y-auto p-2">
        {error ? (
          <div className="rounded-lg border border-rose-200 bg-rose-50/70 p-3 text-[12px] text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
            {error}
          </div>
        ) : loading && items.length === 0 ? (
          <div className="flex flex-col gap-2 p-1">
            {Array.from({ length: 8 }).map((_, i) => (
              <div
                key={i}
                className="h-[76px] animate-pulse rounded-lg bg-stone-200/60 dark:bg-stone-800/50"
              />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="px-4 py-12 text-center">
            <p className="text-[13px] font-medium text-stone-600 dark:text-stone-300">
              {mode === 'search' ? `No matches for “${query}”` : 'No entries found'}
            </p>
            <p className="mt-1 text-[12px] text-stone-400 dark:text-stone-500">
              {mode === 'search'
                ? 'Try another script, pinyin without tones, or clear the language filter.'
                : 'Try another letter or part of speech.'}
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-1">
            {items.map((entry) => {
              const isSelected = entry.id === selectedId;
              const meta = LANG_META[entry.lang];
              const otherLangs = getOtherLangs(entry.lang);
              const bridges = otherLangs
                .map((targetLang) => ({
                  lang: targetLang,
                  words: entry.bridgePreview[targetLang]?.slice(0, 2) ?? [],
                }))
                .filter((b) => b.words.length > 0);

              return (
                <button
                  key={entry.id}
                  ref={isSelected ? activeCardRef : undefined}
                  type="button"
                  onClick={() => onSelectEntry(entry)}
                  className={`group w-full rounded-lg px-3 py-2.5 text-left transition-all ${
                    isSelected
                      ? 'bg-white shadow-xs ring-1 ring-indigo-500/35 dark:bg-[#1e2025] dark:ring-indigo-400/40'
                      : 'hover:bg-white/75 dark:hover:bg-[#1a1c20]'
                  }`}
                >
                  {/* Top row: badge + headword + pinyin + POS */}
                  <div className="flex items-baseline gap-2">
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide ${meta.badgeClass}`}
                    >
                      {meta.shortLabel}
                    </span>
                    <span className="truncate text-[15px] font-semibold tracking-tight text-stone-900 dark:text-stone-100">
                      {renderHeadword(entry.lang, entry.displayHeadword, entry.altScript, zhScript)}
                    </span>
                    {entry.pinyin && (
                      <span className="truncate text-[12px] font-medium text-stone-500 dark:text-stone-400">
                        {renderPinyin(entry.pinyin, toneColors)}
                      </span>
                    )}
                    <span className="ml-auto shrink-0 text-[11px] text-stone-400 italic dark:text-stone-500">
                      {entry.pos}
                    </span>
                  </div>

                  {/* Gloss */}
                  {entry.previewGloss && (
                    <p className="mt-1 line-clamp-1 text-[12.5px] leading-snug text-stone-600 dark:text-stone-300">
                      {entry.previewGloss}
                    </p>
                  )}

                  {/* Mini Tri-lingual Bridge Preview */}
                  {bridges.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11.5px] text-stone-500 dark:text-stone-400">
                      {bridges.map((b) => (
                        <span key={b.lang} className="inline-flex items-center gap-1 truncate max-w-full">
                          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${LANG_META[b.lang].dotClass}`} />
                          <span className={`truncate ${b.lang === 'zh' ? 'font-zh' : ''}`}>
                            {b.lang === 'ru'
                              ? b.words.map((w, idx) => (
                                  <span key={idx}>
                                    {idx > 0 ? ', ' : ''}
                                    {renderStressedRussian(w)}
                                  </span>
                                ))
                              : b.words.join(', ')}
                          </span>
                        </span>
                      ))}
                    </div>
                  )}
                </button>
              );
            })}

            {hasMore && (
              <button
                type="button"
                onClick={onLoadMore}
                disabled={loadingMore}
                className="mt-1 flex w-full items-center justify-center gap-2 rounded-lg border border-stone-200/80 bg-white/80 py-2 text-[12px] font-medium text-stone-600 transition-colors hover:bg-white hover:text-stone-900 disabled:opacity-50 dark:border-stone-800 dark:bg-[#1a1b1e] dark:text-stone-300 dark:hover:bg-stone-800"
              >
                {loadingMore ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Loading…
                  </>
                ) : (
                  'Load more'
                )}
              </button>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
