import { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Loader2,
  Sparkles,
  Volume2,
} from 'lucide-react';
import type { EntryDetail, Lang, StatsResponse, TranslationLink } from '@shared/types';
import {
  type ChineseScript,
  LANG_META,
  POS_DISPLAY,
  formatBytes,
  formatNumber,
  getChineseDisplay,
  getOtherLangs,
  renderPinyin,
  renderStressedRussian,
} from '../utils/typography';
import { InflectionTable } from './InflectionTable';

export type TtsState = 'idle' | 'loading' | 'playing';

interface EntryViewProps {
  entry: EntryDetail | null;
  loading: boolean;
  error: string | null;
  stats: StatsResponse | null;
  canGoBack: boolean;
  canGoForward: boolean;
  onGoBack: () => void;
  onGoForward: () => void;
  onJumpToEntryId: (id: number) => void;
  onLookupWord: (lang: Lang, word: string) => void;
  onQuickSearch: (query: string) => void;
  onToggleBookmark: (entry: EntryDetail) => void;
  onSpeak: (lang: Lang, text: string) => void;
  ttsState: TtsState;
  zhScript: ChineseScript;
  toneColors: boolean;
}

const EXAMPLE_SEARCHES: ReadonlyArray<{ query: string; lang: Lang; hint: string }> = [
  { query: 'собака', lang: 'ru', hint: 'dog' },
  { query: 'привет', lang: 'ru', hint: 'hello' },
  { query: 'dictionary', lang: 'en', hint: 'словарь · 字典' },
  { query: 'water', lang: 'en', hint: 'вода · 水' },
  { query: '字典', lang: 'zh', hint: 'zìdiǎn' },
  { query: 'nihao', lang: 'zh', hint: '你好' },
];

const SHORTCUTS: ReadonlyArray<{ keys: string; label: string }> = [
  { keys: '⌘K / /', label: 'Focus search' },
  { keys: '↑  ↓', label: 'Navigate list' },
  { keys: '⌘[  ⌘]', label: 'Back / Forward' },
  { keys: '⌘P', label: 'Pronounce' },
  { keys: '⌘D', label: 'Bookmark' },
  { keys: 'R', label: 'Random word' },
];

function ClickableExampleText({
  text,
  lang,
  onWordClick,
}: {
  text: string;
  lang: Lang;
  onWordClick: (lang: Lang, word: string) => void;
}) {
  if (lang === 'zh') {
    // Allow clicking individual Hanzi or contiguous runs
    const segments = text.split(/([\u3400-\u9FFF\uF900-\uFAFF]+)/);
    return (
      <span className="font-zh">
        {segments.map((seg, idx) => {
          if (/^[\u3400-\u9FFF\uF900-\uFAFF]+$/.test(seg)) {
            return (
              <span key={idx}>
                {Array.from(seg).map((ch, cIdx) => (
                  <button
                    key={cIdx}
                    type="button"
                    onClick={() => onWordClick('zh', ch)}
                    title={`Look up ${ch}`}
                    className="rounded transition-colors hover:bg-rose-500/15 hover:text-rose-700 dark:hover:text-rose-300"
                  >
                    {ch}
                  </button>
                ))}
              </span>
            );
          }
          return <span key={idx}>{seg}</span>;
        })}
      </span>
    );
  }

  // Split by word boundaries for Russian / English while preserving combining accents
  const tokens = text.split(/([^\p{L}\u0300\u0301'-]+)/u);
  return (
    <>
      {tokens.map((tok, idx) => {
        if (/[\p{L}]{2,}/u.test(tok)) {
          const cleanTok = tok.normalize('NFD').replace(/[\u0300\u0301]/g, '').normalize('NFC');
          return (
            <button
              key={idx}
              type="button"
              onClick={() => onWordClick(lang, cleanTok)}
              title={`Look up “${cleanTok}”`}
              className="rounded px-0.5 -mx-0.5 transition-colors hover:bg-indigo-500/12 hover:text-indigo-700 dark:hover:text-indigo-300"
            >
              {lang === 'ru' ? renderStressedRussian(tok) : tok}
            </button>
          );
        }
        return <span key={idx}>{tok}</span>;
      })}
    </>
  );
}

function BridgeChip({
  link,
  toneColors,
  onClick,
}: {
  link: TranslationLink;
  toneColors: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group inline-flex max-w-full flex-col items-start rounded-lg border border-stone-200/80 bg-white px-3 py-1.5 text-left transition-all hover:border-indigo-400/60 hover:bg-indigo-50/40 hover:shadow-2xs dark:border-stone-800 dark:bg-[#1a1c20] dark:hover:border-indigo-400/50 dark:hover:bg-indigo-500/10"
    >
      <div className="flex max-w-full items-baseline gap-1.5">
        <span
          className={`truncate text-[14.5px] font-semibold text-stone-900 group-hover:text-indigo-700 dark:text-stone-100 dark:group-hover:text-indigo-300 ${
            link.dstLang === 'zh' ? 'font-zh' : ''
          }`}
        >
          {link.dstLang === 'ru' ? renderStressedRussian(link.dstDisplay) : link.dstDisplay}
        </span>
        {link.dstRoman && (
          <span className="truncate text-[12px] text-stone-500 dark:text-stone-400">
            {link.dstLang === 'zh' ? renderPinyin(link.dstRoman, toneColors) : link.dstRoman}
          </span>
        )}
      </div>
      {link.senseHint && (
        <span className="mt-0.5 max-w-[220px] truncate text-[11px] text-stone-400 dark:text-stone-500">
          {link.senseHint}
        </span>
      )}
    </button>
  );
}

export function EntryView({
  entry,
  loading,
  error,
  stats,
  canGoBack,
  canGoForward,
  onGoBack,
  onGoForward,
  onJumpToEntryId,
  onLookupWord,
  onQuickSearch,
  onToggleBookmark,
  onSpeak,
  ttsState,
  zhScript,
  toneColors,
}: EntryViewProps) {
  const [copied, setCopied] = useState(false);
  const [etymologyOpen, setEtymologyOpen] = useState(true);

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      // Clipboard unavailable
    }
  };

  if (loading && !entry) {
    return (
      <main className="flex-1 overflow-y-auto px-8 py-10">
        <div className="mx-auto max-w-[820px] space-y-6">
          <div className="h-10 w-64 animate-pulse rounded-lg bg-stone-200/70 dark:bg-stone-800/60" />
          <div className="grid grid-cols-2 gap-4">
            <div className="h-28 animate-pulse rounded-xl bg-stone-200/60 dark:bg-stone-800/50" />
            <div className="h-28 animate-pulse rounded-xl bg-stone-200/60 dark:bg-stone-800/50" />
          </div>
          <div className="space-y-3">
            <div className="h-5 w-full animate-pulse rounded bg-stone-200/60 dark:bg-stone-800/50" />
            <div className="h-5 w-5/6 animate-pulse rounded bg-stone-200/60 dark:bg-stone-800/50" />
            <div className="h-5 w-2/3 animate-pulse rounded bg-stone-200/60 dark:bg-stone-800/50" />
          </div>
        </div>
      </main>
    );
  }

  if (error && !entry) {
    return (
      <main className="flex flex-1 items-center justify-center p-8">
        <div className="max-w-md rounded-xl border border-rose-200 bg-rose-50/70 p-5 text-center dark:border-rose-900/60 dark:bg-rose-950/30">
          <p className="text-[14px] font-medium text-rose-700 dark:text-rose-300">
            Could not load entry
          </p>
          <p className="mt-1 text-[12.5px] text-rose-600/80 dark:text-rose-400/80">{error}</p>
        </div>
      </main>
    );
  }

  // Empty / Welcome State
  if (!entry) {
    return (
      <main className="flex-1 overflow-y-auto px-6 py-10 sm:px-10">
        <div className="mx-auto max-w-[720px] space-y-8">
          <div className="space-y-2.5 pt-4">
            <div className="inline-flex items-center gap-2 rounded-full border border-stone-200/80 bg-white px-3 py-1 text-[12px] font-medium text-stone-600 shadow-2xs dark:border-stone-800 dark:bg-[#17181c] dark:text-stone-300">
              <Sparkles className="h-3.5 w-3.5 text-indigo-500" />
              Local Offline Trilingual Reference
            </div>
            <h1 className="font-display text-3xl font-semibold tracking-tight text-stone-900 sm:text-4xl dark:text-stone-50">
              Russian · English · Chinese
            </h1>
            <p className="max-w-xl text-[15px] leading-relaxed text-stone-500 dark:text-stone-400">
              Search seamlessly in Cyrillic, English, Simplified or Traditional Hanzi, or toneless
              Pinyin. Click any translation chip or character to jump across languages.
            </p>
          </div>

          {/* Quick Example Searches */}
          <div className="space-y-2.5">
            <h2 className="text-[11px] font-semibold tracking-wider text-stone-400 uppercase dark:text-stone-500">
              Try an Example
            </h2>
            <div className="flex flex-wrap gap-2">
              {EXAMPLE_SEARCHES.map((ex) => {
                const meta = LANG_META[ex.lang];
                return (
                  <button
                    key={ex.query}
                    type="button"
                    onClick={() => onQuickSearch(ex.query)}
                    className="group inline-flex items-center gap-2 rounded-lg border border-stone-200/80 bg-white px-3 py-2 text-left transition-all hover:border-indigo-400/60 hover:shadow-xs dark:border-stone-800 dark:bg-[#17181c] dark:hover:border-indigo-400/50"
                  >
                    <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`} />
                    <span
                      className={`text-[14px] font-semibold text-stone-800 group-hover:text-indigo-600 dark:text-stone-100 dark:group-hover:text-indigo-400 ${
                        ex.lang === 'zh' ? 'font-zh' : ''
                      }`}
                    >
                      {ex.query}
                    </span>
                    <span className="text-[12px] text-stone-400 dark:text-stone-500">
                      {ex.hint}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Database Stats */}
          {stats && (
            <div className="space-y-2.5">
              <h2 className="text-[11px] font-semibold tracking-wider text-stone-400 uppercase dark:text-stone-500">
                Local Database
              </h2>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-xl border border-stone-200/80 bg-white p-3.5 dark:border-stone-800/80 dark:bg-[#17181c]">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-stone-500 dark:text-stone-400">
                    <span className={`h-1.5 w-1.5 rounded-full ${LANG_META.ru.dotClass}`} />
                    Русский
                  </div>
                  <div className="mt-1 text-xl font-semibold tracking-tight text-stone-900 dark:text-stone-100">
                    {formatNumber(stats.entries.ru)}
                  </div>
                </div>
                <div className="rounded-xl border border-stone-200/80 bg-white p-3.5 dark:border-stone-800/80 dark:bg-[#17181c]">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-stone-500 dark:text-stone-400">
                    <span className={`h-1.5 w-1.5 rounded-full ${LANG_META.en.dotClass}`} />
                    English
                  </div>
                  <div className="mt-1 text-xl font-semibold tracking-tight text-stone-900 dark:text-stone-100">
                    {formatNumber(stats.entries.en)}
                  </div>
                </div>
                <div className="rounded-xl border border-stone-200/80 bg-white p-3.5 dark:border-stone-800/80 dark:bg-[#17181c]">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-stone-500 dark:text-stone-400">
                    <span className={`h-1.5 w-1.5 rounded-full ${LANG_META.zh.dotClass}`} />
                    中文
                  </div>
                  <div className="mt-1 text-xl font-semibold tracking-tight text-stone-900 dark:text-stone-100">
                    {formatNumber(stats.entries.zh)}
                  </div>
                </div>
                <div className="rounded-xl border border-stone-200/80 bg-white p-3.5 dark:border-stone-800/80 dark:bg-[#17181c]">
                  <div className="text-[11px] font-medium text-stone-500 dark:text-stone-400">
                    Bridge Links
                  </div>
                  <div className="mt-1 text-xl font-semibold tracking-tight text-stone-900 dark:text-stone-100">
                    {formatNumber(stats.links)}
                  </div>
                  {stats.dbSizeBytes > 0 && (
                    <div className="mt-0.5 text-[10.5px] text-stone-400 dark:text-stone-500">
                      {formatBytes(stats.dbSizeBytes)}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Keyboard Shortcuts */}
          <div className="rounded-xl border border-stone-200/70 bg-stone-100/50 p-4 dark:border-stone-800/70 dark:bg-[#16171b]">
            <h2 className="mb-3 text-[11px] font-semibold tracking-wider text-stone-400 uppercase dark:text-stone-500">
              Keyboard Shortcuts
            </h2>
            <div className="grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-3">
              {SHORTCUTS.map((sc) => (
                <div key={sc.label} className="flex items-center justify-between gap-2 text-[12.5px]">
                  <span className="text-stone-500 dark:text-stone-400">{sc.label}</span>
                  <kbd className="rounded border border-stone-200 bg-white px-1.5 py-0.5 text-[11px] font-medium text-stone-600 shadow-2xs dark:border-stone-700 dark:bg-stone-800 dark:text-stone-300">
                    {sc.keys}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        </div>
      </main>
    );
  }

  const meta = LANG_META[entry.lang];
  const otherLangs = getOtherLangs(entry.lang);
  const zhDisplay =
    entry.lang === 'zh'
      ? getChineseDisplay(entry.displayHeadword, entry.altScript, zhScript)
      : null;

  const hasRelations =
    (entry.relations.synonyms?.length ?? 0) > 0 ||
    (entry.relations.antonyms?.length ?? 0) > 0 ||
    (entry.relations.derived?.length ?? 0) > 0 ||
    (entry.relations.related?.length ?? 0) > 0;

  const hasAnyBridge =
    entry.links[otherLangs[0]].length > 0 || entry.links[otherLangs[1]].length > 0;

  const speakText =
    entry.lang === 'zh' && zhDisplay ? zhDisplay.primary : entry.headword;

  return (
    <main className="flex-1 overflow-y-auto px-6 py-7 sm:px-10">
      <article className="mx-auto max-w-[820px] space-y-7 pb-16">
        {/* Top Navigation Row */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onGoBack}
              disabled={!canGoBack}
              title="Back (⌘[)"
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-stone-200/80 bg-white text-stone-600 transition-colors hover:bg-stone-100 hover:text-stone-900 disabled:opacity-35 dark:border-stone-800 dark:bg-[#17181c] dark:text-stone-300 dark:hover:bg-stone-800"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onGoForward}
              disabled={!canGoForward}
              title="Forward (⌘])"
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-stone-200/80 bg-white text-stone-600 transition-colors hover:bg-stone-100 hover:text-stone-900 disabled:opacity-35 dark:border-stone-800 dark:bg-[#17181c] dark:text-stone-300 dark:hover:bg-stone-800"
            >
              <ArrowRight className="h-4 w-4" />
            </button>
            {loading && (
              <Loader2 className="ml-2 h-4 w-4 animate-spin text-stone-400" />
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {/* Listen */}
            <button
              type="button"
              onClick={() => onSpeak(entry.lang, speakText)}
              title="Pronounce (⌘P)"
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-[12.5px] font-medium transition-all ${
                ttsState === 'playing'
                  ? 'border-indigo-400/60 bg-indigo-50 text-indigo-700 dark:border-indigo-400/50 dark:bg-indigo-500/15 dark:text-indigo-300'
                  : 'border-stone-200/80 bg-white text-stone-700 hover:bg-stone-100 dark:border-stone-800 dark:bg-[#17181c] dark:text-stone-200 dark:hover:bg-stone-800'
              }`}
            >
              {ttsState === 'loading' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Volume2 className={`h-3.5 w-3.5 ${ttsState === 'playing' ? 'animate-pulse' : ''}`} />
              )}
              <span>{ttsState === 'playing' ? 'Playing' : 'Listen'}</span>
            </button>

            {/* Copy */}
            <button
              type="button"
              onClick={() => void handleCopy(zhDisplay ? zhDisplay.primary : entry.displayHeadword)}
              title="Copy headword"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-stone-200/80 bg-white px-2.5 text-[12.5px] font-medium text-stone-600 transition-colors hover:bg-stone-100 hover:text-stone-900 dark:border-stone-800 dark:bg-[#17181c] dark:text-stone-300 dark:hover:bg-stone-800"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span className="text-emerald-600 dark:text-emerald-400">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Copy</span>
                </>
              )}
            </button>

            {/* Bookmark */}
            <button
              type="button"
              onClick={() => onToggleBookmark(entry)}
              title={entry.bookmarked ? 'Remove bookmark (⌘D)' : 'Bookmark entry (⌘D)'}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[12.5px] font-medium transition-colors ${
                entry.bookmarked
                  ? 'border-amber-400/50 bg-amber-50 text-amber-700 dark:border-amber-400/40 dark:bg-amber-500/15 dark:text-amber-300'
                  : 'border-stone-200/80 bg-white text-stone-600 hover:bg-stone-100 hover:text-stone-900 dark:border-stone-800 dark:bg-[#17181c] dark:text-stone-300 dark:hover:bg-stone-800'
              }`}
            >
              <Bookmark className={`h-3.5 w-3.5 ${entry.bookmarked ? 'fill-current' : ''}`} />
              <span className="hidden sm:inline">{entry.bookmarked ? 'Saved' : 'Save'}</span>
            </button>
          </div>
        </div>

        {/* Headword & Phonetics Header */}
        <header className="space-y-2.5 border-b border-stone-200/80 pb-6 dark:border-stone-800/80">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-md px-2 py-0.5 text-[11px] font-semibold tracking-wide ${meta.badgeClass}`}>
              {meta.nativeName}
            </span>
            <span className="rounded-md bg-stone-200/70 px-2 py-0.5 text-[11px] font-medium text-stone-600 italic dark:bg-stone-800 dark:text-stone-300">
              {POS_DISPLAY[entry.pos] ?? entry.pos}
            </span>
            {entry.source && (
              <span className="text-[11px] text-stone-400 dark:text-stone-500">
                · {entry.source}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <h1
              className={`font-display text-4xl font-bold tracking-tight text-stone-950 sm:text-[44px] sm:leading-[1.15] dark:text-stone-50 ${
                entry.lang === 'zh' ? 'font-zh' : ''
              }`}
            >
              {entry.lang === 'ru'
                ? renderStressedRussian(entry.displayHeadword)
                : zhDisplay
                  ? zhDisplay.primary
                  : entry.displayHeadword}
            </h1>

            {zhDisplay?.secondary && (
              <span
                className="font-zh text-2xl font-normal text-stone-400 dark:text-stone-500"
                title={zhScript === 'simplified' ? 'Traditional' : 'Simplified'}
              >
                {zhDisplay.secondary}
              </span>
            )}
          </div>

          {(entry.pinyin || entry.ipa) && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-0.5">
              {entry.pinyin && (
                <span className="text-[18px] font-medium tracking-wide text-stone-700 dark:text-stone-200">
                  {renderPinyin(entry.pinyin, toneColors)}
                </span>
              )}
              {entry.ipa && (
                <span className="font-mono-ipa text-[14px] text-stone-500 dark:text-stone-400">
                  {entry.ipa}
                </span>
              )}
            </div>
          )}
        </header>

        {/* Tri-Lingual Bridge Panel */}
        {hasAnyBridge && (
          <section aria-label="Translations" className="grid gap-4 sm:grid-cols-2">
            {otherLangs.map((targetLang) => {
              const targetMeta = LANG_META[targetLang];
              const links = entry.links[targetLang];
              return (
                <div
                  key={targetLang}
                  className={`rounded-xl border bg-stone-100/55 p-4 dark:bg-[#16171b] ${targetMeta.accentBorderClass}`}
                >
                  <div className="mb-3 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className={`h-2 w-2 rounded-full ${targetMeta.dotClass}`} />
                      <h2
                        className={`text-[12px] font-semibold tracking-wider text-stone-600 uppercase dark:text-stone-300 ${
                          targetLang === 'zh' ? 'font-zh' : ''
                        }`}
                      >
                        {targetMeta.nativeName}
                      </h2>
                    </div>
                    <span className="text-[11px] text-stone-400 dark:text-stone-500">
                      {links.length}
                    </span>
                  </div>

                  {links.length === 0 ? (
                    <p className="text-[12.5px] text-stone-400 italic dark:text-stone-500">
                      No direct {targetMeta.englishName} links
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {links.slice(0, 12).map((link, idx) => (
                        <BridgeChip
                          key={`${link.dstWord}-${idx}`}
                          link={link}
                          toneColors={toneColors}
                          onClick={() => {
                            if (link.targetEntryId) {
                              onJumpToEntryId(link.targetEntryId);
                            } else {
                              onLookupWord(link.dstLang, link.dstWord);
                            }
                          }}
                        />
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </section>
        )}

        {/* Definitions & Examples */}
        {entry.senses.length > 0 && (
          <section aria-label="Definitions" className="space-y-4">
            <h2 className="text-[12px] font-semibold tracking-wider text-stone-400 uppercase dark:text-stone-500">
              Definitions
            </h2>
            <ol className="space-y-4">
              {entry.senses.map((sense, sIdx) => (
                <li key={sIdx} className="flex gap-3.5">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-stone-200/75 text-[11px] font-semibold text-stone-600 dark:bg-stone-800 dark:text-stone-400">
                    {sIdx + 1}
                  </span>
                  <div className="min-w-0 flex-1 space-y-2">
                    {sense.tags && sense.tags.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {sense.tags.slice(0, 6).map((tag, tIdx) => (
                          <span
                            key={tIdx}
                            className="rounded bg-stone-200/60 px-1.5 py-0.5 text-[10.5px] font-medium text-stone-500 dark:bg-stone-800/90 dark:text-stone-400"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="space-y-1">
                      {sense.glosses.map((gloss, gIdx) => (
                        <p
                          key={gIdx}
                          className={`leading-relaxed ${
                            gIdx === 0
                              ? 'text-[15.5px] text-stone-900 dark:text-stone-100'
                              : 'pl-3 text-[14px] text-stone-600 border-l-2 border-stone-200 dark:border-stone-800 dark:text-stone-300'
                          }`}
                        >
                          {gloss}
                        </p>
                      ))}
                    </div>

                    {sense.examples && sense.examples.length > 0 && (
                      <div className="space-y-2 pt-1">
                        {sense.examples.slice(0, 4).map((ex, eIdx) => (
                          <div
                            key={eIdx}
                            className="rounded-lg border-l-2 border-stone-300/80 bg-stone-100/50 py-2 pr-3 pl-3.5 dark:border-stone-700 dark:bg-[#16171b]"
                          >
                            <p className="text-[14.5px] leading-relaxed text-stone-800 dark:text-stone-200">
                              <ClickableExampleText
                                text={ex.text}
                                lang={entry.lang}
                                onWordClick={onLookupWord}
                              />
                            </p>
                            {ex.roman && (
                              <p className="mt-0.5 text-[12.5px] text-stone-500 dark:text-stone-400">
                                {entry.lang === 'zh' ? renderPinyin(ex.roman, toneColors) : ex.roman}
                              </p>
                            )}
                            {ex.translation && (
                              <p className="mt-1 text-[13.5px] text-stone-600 dark:text-stone-300">
                                {ex.translation}
                              </p>
                            )}
                            {ex.literal && (
                              <p className="mt-0.5 text-[12px] text-stone-400 italic dark:text-stone-500">
                                lit. “{ex.literal}”
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          </section>
        )}

        {/* Character Breakdown (Chinese multi-character entries) */}
        {entry.charBreakdown.length > 0 && (
          <section aria-label="Character breakdown" className="space-y-3">
            <h2 className="text-[12px] font-semibold tracking-wider text-stone-400 uppercase dark:text-stone-500">
              Character Breakdown
            </h2>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4">
              {entry.charBreakdown.map((item, idx) => (
                <button
                  key={`${item.char}-${idx}`}
                  type="button"
                  onClick={() => {
                    if (item.entryId) {
                      onJumpToEntryId(item.entryId);
                    } else {
                      onLookupWord('zh', item.char);
                    }
                  }}
                  className="group flex flex-col items-start rounded-xl border border-stone-200/80 bg-white p-3 text-left transition-all hover:border-rose-400/60 hover:shadow-xs dark:border-stone-800/80 dark:bg-[#17181c] dark:hover:border-rose-400/50"
                >
                  <div className="flex w-full items-baseline justify-between gap-2">
                    <span className="font-zh text-2xl font-semibold text-stone-900 group-hover:text-rose-600 dark:text-stone-100 dark:group-hover:text-rose-400">
                      {item.char}
                    </span>
                    {item.pinyin && (
                      <span className="truncate text-[12px] font-medium text-stone-500 dark:text-stone-400">
                        {renderPinyin(item.pinyin, toneColors)}
                      </span>
                    )}
                  </div>
                  {item.gloss && (
                    <span className="mt-1.5 line-clamp-2 text-[12px] leading-snug text-stone-500 dark:text-stone-400">
                      {item.gloss}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Inflections / Grammar */}
        {entry.forms.length > 0 && (
          <InflectionTable lang={entry.lang} pos={entry.pos} forms={entry.forms} />
        )}

        {/* Etymology */}
        {entry.etymology && (
          <section className="rounded-xl border border-stone-200/80 bg-white/70 dark:border-stone-800/80 dark:bg-[#17181c]/70">
            <button
              type="button"
              onClick={() => setEtymologyOpen((o) => !o)}
              className="flex w-full items-center justify-between px-4 py-3 text-left transition-colors hover:bg-stone-100/60 dark:hover:bg-stone-800/40"
            >
              <div className="flex items-center gap-2">
                {etymologyOpen ? (
                  <ChevronDown className="h-4 w-4 text-stone-400" />
                ) : (
                  <ChevronRight className="h-4 w-4 text-stone-400" />
                )}
                <h3 className="text-[12px] font-semibold tracking-wider text-stone-500 uppercase dark:text-stone-400">
                  Etymology
                </h3>
              </div>
            </button>
            {etymologyOpen && (
              <div className="border-t border-stone-200/70 px-4 py-3 text-[13.5px] leading-relaxed text-stone-600 dark:border-stone-800/70 dark:text-stone-300">
                {entry.etymology}
              </div>
            )}
          </section>
        )}

        {/* Semantic Relations */}
        {hasRelations && (
          <section aria-label="Related words" className="space-y-3">
            <h2 className="text-[12px] font-semibold tracking-wider text-stone-400 uppercase dark:text-stone-500">
              Semantic Relations
            </h2>
            <div className="space-y-3 rounded-xl border border-stone-200/80 bg-white/70 p-4 dark:border-stone-800/80 dark:bg-[#17181c]/70">
              {(
                [
                  { label: 'Synonyms', items: entry.relations.synonyms },
                  { label: 'Antonyms', items: entry.relations.antonyms },
                  { label: 'Derived', items: entry.relations.derived },
                  { label: 'Related', items: entry.relations.related },
                ] as const
              ).map(({ label, items }) => {
                if (!items || items.length === 0) return null;
                return (
                  <div key={label} className="flex flex-col gap-1.5 sm:flex-row sm:items-baseline sm:gap-3">
                    <span className="w-20 shrink-0 text-[11.5px] font-semibold text-stone-400 dark:text-stone-500">
                      {label}
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {items.slice(0, 20).map((word, idx) => (
                        <button
                          key={`${word}-${idx}`}
                          type="button"
                          onClick={() => onLookupWord(entry.lang, word)}
                          className={`rounded-md border border-stone-200/80 bg-stone-50 px-2 py-0.5 text-[13px] text-stone-700 transition-colors hover:border-indigo-400/60 hover:bg-indigo-50/60 hover:text-indigo-700 dark:border-stone-800 dark:bg-stone-900/60 dark:text-stone-300 dark:hover:border-indigo-400/50 dark:hover:text-indigo-300 ${
                            entry.lang === 'zh' ? 'font-zh' : ''
                          }`}
                        >
                          {entry.lang === 'ru' ? renderStressedRussian(word) : word}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </article>
    </main>
  );
}
