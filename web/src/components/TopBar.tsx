import type { RefObject } from 'react';
import {
  Bookmark,
  BookOpen,
  Clock,
  Compass,
  Languages,
  Moon,
  Power,
  Search,
  Shuffle,
  Sun,
  X,
} from 'lucide-react';
import type { Lang } from '@shared/types';
import type { ChineseScript } from '../utils/typography';

export type LangFilter = Lang | 'all';
export type SidebarMode = 'search' | 'browse';
export type AppView = 'dictionary' | 'translate';

interface TopBarProps {
  activeView: AppView;
  onViewChange: (view: AppView) => void;
  query: string;
  onQueryChange: (q: string) => void;
  searchInputRef: RefObject<HTMLInputElement | null>;
  langFilter: LangFilter;
  onLangFilterChange: (lang: LangFilter) => void;
  zhScript: ChineseScript;
  onZhScriptToggle: () => void;
  toneColors: boolean;
  onToneColorsToggle: () => void;
  sidebarMode: SidebarMode;
  onBrowseClick: () => void;
  bookmarkCount: number;
  onOpenBookmarks: () => void;
  onOpenHistory: () => void;
  onRandomClick: () => void;
  isRandomLoading: boolean;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onLogoClick: () => void;
  onQuitClick: () => void;
  isQuitting: boolean;
}

const LANG_OPTIONS: ReadonlyArray<{ value: LangFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'ru', label: 'Рус' },
  { value: 'en', label: 'Eng' },
  { value: 'zh', label: '中文' },
];

export function TopBar({
  activeView,
  onViewChange,
  query,
  onQueryChange,
  searchInputRef,
  langFilter,
  onLangFilterChange,
  zhScript,
  onZhScriptToggle,
  toneColors,
  onToneColorsToggle,
  sidebarMode,
  onBrowseClick,
  bookmarkCount,
  onOpenBookmarks,
  onOpenHistory,
  onRandomClick,
  isRandomLoading,
  darkMode,
  onToggleDarkMode,
  onLogoClick,
  onQuitClick,
  isQuitting,
}: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-3 border-b border-stone-200/80 bg-[#fbfbfa]/90 px-4 backdrop-blur-md dark:border-stone-800/80 dark:bg-[#111214]/90">
      {/* Brand */}
      <button
        type="button"
        onClick={onLogoClick}
        className="flex shrink-0 items-center gap-2 rounded-lg px-1.5 py-1 text-left transition-colors hover:bg-stone-200/60 dark:hover:bg-stone-800/70"
        title="Home"
      >
        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-stone-900 text-white shadow-xs dark:bg-stone-100 dark:text-stone-900">
          <BookOpen className="h-4 w-4" />
        </span>
        <div className="hidden leading-tight xl:block">
          <div className="text-[13px] font-semibold tracking-tight text-stone-900 dark:text-stone-100">
            Trilingual
          </div>
          <div className="text-[10px] font-medium tracking-wider text-stone-400 uppercase dark:text-stone-500">
            RU · EN · ZH
          </div>
        </div>
      </button>

      {/* Dictionary / Translate View Switcher */}
      <div
        role="tablist"
        aria-label="Workspace view"
        className="flex shrink-0 items-center rounded-lg bg-stone-200/70 p-0.5 dark:bg-stone-800/80"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeView === 'dictionary'}
          onClick={() => onViewChange('dictionary')}
          className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12.5px] font-medium transition-all ${
            activeView === 'dictionary'
              ? 'bg-white text-stone-900 shadow-xs dark:bg-stone-700 dark:text-stone-50'
              : 'text-stone-600 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-200'
          }`}
        >
          <BookOpen className="h-3.5 w-3.5" />
          <span>Dictionary</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeView === 'translate'}
          onClick={() => onViewChange('translate')}
          className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12.5px] font-medium transition-all ${
            activeView === 'translate'
              ? 'bg-white text-[#1a73e8] shadow-xs dark:bg-stone-700 dark:text-[#8ab4f8]'
              : 'text-stone-600 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-200'
          }`}
        >
          <Languages className="h-3.5 w-3.5" />
          <span>Translate</span>
        </button>
      </div>

      {/* Instant Search Input (Dictionary view) */}
      {activeView === 'dictionary' && (
        <>
      <div className="relative flex min-w-0 flex-1 max-w-xl items-center">
        <Search className="pointer-events-none absolute left-3 h-4 w-4 text-stone-400 dark:text-stone-500" />
        <input
          ref={searchInputRef}
          type="text"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder="Search Russian, English, 汉字, or pinyin…"
          spellCheck={false}
          autoComplete="off"
          aria-label="Search dictionary"
          className="h-9 w-full rounded-lg border border-stone-200/90 bg-white pr-14 pl-9 text-[14px] text-stone-900 shadow-2xs transition-all placeholder:text-stone-400 focus:border-indigo-500/70 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none dark:border-stone-800 dark:bg-[#18191c] dark:text-stone-100 dark:placeholder:text-stone-500 dark:focus:border-indigo-400/70 dark:focus:ring-indigo-400/15"
        />
        {query ? (
          <button
            type="button"
            onClick={() => {
              onQueryChange('');
              searchInputRef.current?.focus();
            }}
            aria-label="Clear search"
            className="absolute right-2 flex h-6 w-6 items-center justify-center rounded-md text-stone-400 transition-colors hover:bg-stone-100 hover:text-stone-600 dark:hover:bg-stone-800 dark:hover:text-stone-300"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : (
          <kbd className="pointer-events-none absolute right-2.5 hidden rounded border border-stone-200 bg-stone-100/80 px-1.5 py-0.5 text-[11px] font-medium text-stone-400 sm:inline-block dark:border-stone-700 dark:bg-stone-800 dark:text-stone-500">
            ⌘K
          </kbd>
        )}
      </div>

      {/* Language Filter Segmented Control */}
      <div
        role="group"
        aria-label="Filter by language"
        className="hidden shrink-0 items-center rounded-lg bg-stone-200/65 p-0.5 md:flex dark:bg-stone-800/80"
      >
        {LANG_OPTIONS.map((opt) => {
          const active = langFilter === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => onLangFilterChange(opt.value)}
              className={`rounded-md px-2.5 py-1 text-[12px] font-medium transition-all ${
                active
                  ? 'bg-white text-stone-900 shadow-xs dark:bg-stone-700 dark:text-stone-50'
                  : 'text-stone-600 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-200'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
        </>
      )}

      {/* Right Utility & Mode Controls */}
      <div className="ml-auto flex shrink-0 items-center gap-1">
        {/* Simplified / Traditional Toggle */}
        <button
          type="button"
          onClick={onZhScriptToggle}
          title={
            zhScript === 'simplified'
              ? 'Chinese display: Simplified (click for Traditional)'
              : 'Chinese display: Traditional (click for Simplified)'
          }
          className="font-zh flex h-8 items-center gap-0.5 rounded-lg border border-stone-200/80 bg-white px-2 text-[12px] font-medium text-stone-700 transition-colors hover:bg-stone-100 dark:border-stone-800 dark:bg-[#18191c] dark:text-stone-300 dark:hover:bg-stone-800"
        >
          <span className={zhScript === 'simplified' ? 'font-semibold text-rose-600 dark:text-rose-400' : 'text-stone-400 dark:text-stone-500'}>
            简
          </span>
          <span className="text-stone-300 dark:text-stone-600">/</span>
          <span className={zhScript === 'traditional' ? 'font-semibold text-rose-600 dark:text-rose-400' : 'text-stone-400 dark:text-stone-500'}>
            繁
          </span>
        </button>

        {/* Pinyin Tone Color Toggle */}
        <button
          type="button"
          onClick={onToneColorsToggle}
          title={toneColors ? 'Pinyin tone colors: On' : 'Pinyin tone colors: Off'}
          className={`hidden h-8 items-center rounded-lg border px-2 text-[12px] font-medium transition-colors lg:flex ${
            toneColors
              ? 'border-stone-200/80 bg-white text-stone-700 hover:bg-stone-100 dark:border-stone-800 dark:bg-[#18191c] dark:text-stone-200 dark:hover:bg-stone-800'
              : 'border-transparent text-stone-400 hover:bg-stone-200/50 hover:text-stone-600 dark:text-stone-500 dark:hover:bg-stone-800 dark:hover:text-stone-300'
          }`}
        >
          <span className={toneColors ? 'text-rose-600 dark:text-rose-400' : ''}>ā</span>
          <span className={toneColors ? 'text-amber-600 dark:text-amber-400' : ''}>á</span>
          <span className={toneColors ? 'text-emerald-600 dark:text-emerald-400' : ''}>ǎ</span>
          <span className={toneColors ? 'text-sky-600 dark:text-sky-400' : ''}>à</span>
        </button>

        <div className="mx-1 h-4 w-px bg-stone-200 dark:bg-stone-800" />

        {/* Browse */}
        <button
          type="button"
          onClick={onBrowseClick}
          title="Browse dictionary"
          className={`flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium transition-colors ${
            sidebarMode === 'browse' && !query
              ? 'bg-stone-200/80 text-stone-900 dark:bg-stone-800 dark:text-stone-100'
              : 'text-stone-600 hover:bg-stone-200/60 hover:text-stone-900 dark:text-stone-400 dark:hover:bg-stone-800/70 dark:hover:text-stone-100'
          }`}
        >
          <Compass className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Browse</span>
        </button>

        {/* Bookmarks */}
        <button
          type="button"
          onClick={onOpenBookmarks}
          title="Bookmarks"
          className="relative flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium text-stone-600 transition-colors hover:bg-stone-200/60 hover:text-stone-900 dark:text-stone-400 dark:hover:bg-stone-800/70 dark:hover:text-stone-100"
        >
          <Bookmark className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Bookmarks</span>
          {bookmarkCount > 0 && (
            <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-indigo-600 px-1 text-[10px] font-semibold text-white dark:bg-indigo-500">
              {bookmarkCount > 99 ? '99+' : bookmarkCount}
            </span>
          )}
        </button>

        {/* History */}
        <button
          type="button"
          onClick={onOpenHistory}
          title="History"
          className="flex h-8 items-center gap-1.5 rounded-lg px-2 text-[12px] font-medium text-stone-600 transition-colors hover:bg-stone-200/60 hover:text-stone-900 dark:text-stone-400 dark:hover:bg-stone-800/70 dark:hover:text-stone-100"
        >
          <Clock className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">History</span>
        </button>

        {/* Random */}
        <button
          type="button"
          onClick={onRandomClick}
          disabled={isRandomLoading}
          title="Random entry (R)"
          className="flex h-8 items-center gap-1.5 rounded-lg px-2 text-[12px] font-medium text-stone-600 transition-colors hover:bg-stone-200/60 hover:text-stone-900 disabled:opacity-50 dark:text-stone-400 dark:hover:bg-stone-800/70 dark:hover:text-stone-100"
        >
          <Shuffle className={`h-3.5 w-3.5 ${isRandomLoading ? 'animate-spin' : ''}`} />
          <span className="hidden xl:inline">Random</span>
        </button>

        {/* Dark / Light Theme Toggle */}
        <button
          type="button"
          onClick={onToggleDarkMode}
          title={darkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          aria-label="Toggle color theme"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-stone-600 transition-colors hover:bg-stone-200/60 hover:text-stone-900 dark:text-stone-400 dark:hover:bg-stone-800/70 dark:hover:text-stone-100"
        >
          {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>

        {/* Graceful Quit & Free Resources */}
        <button
          type="button"
          onClick={onQuitClick}
          disabled={isQuitting}
          title="Quit server & unload Ollama models from RAM"
          aria-label="Quit dictionary server"
          className="flex h-8 items-center gap-1 rounded-lg px-2 text-[12px] font-medium text-stone-500 transition-colors hover:bg-rose-500/10 hover:text-rose-600 disabled:opacity-50 dark:text-stone-400 dark:hover:bg-rose-500/15 dark:hover:text-rose-400"
        >
          <Power className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">{isQuitting ? 'Stopping…' : 'Quit'}</span>
        </button>
      </div>
    </header>
  );
}
