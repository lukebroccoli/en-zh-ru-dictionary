import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  BookmarkItem,
  BrowseMode,
  EntryDetail,
  EntrySummary,
  HistoryItem,
  Lang,
  StatsResponse,
} from '@shared/types';
import {
  browseEntries,
  clearHistory,
  fetchBookmarks,
  fetchEntry,
  fetchHistory,
  fetchStats,
  getTtsUrl,
  lookupEntry,
  recordHistory,
  removeBookmark,
  saveBookmark,
  searchEntries,
  shutdownServer,
} from './api';
import { BookmarksPanel, type DrawerTab } from './components/BookmarksPanel';
import { EntryView, type TtsState } from './components/EntryView';
import { SidebarList } from './components/SidebarList';
import { type AppView, type LangFilter, type SidebarMode, TopBar } from './components/TopBar';
import { TranslatePage } from './components/TranslatePage';
import type { ChineseScript } from './utils/typography';

const PAGE_SIZE = 40;

const SPEECH_LOCALE: Record<Lang, string> = {
  ru: 'ru-RU',
  en: 'en-US',
  zh: 'zh-CN',
};

function readInitialDarkMode(): boolean {
  try {
    const saved = localStorage.getItem('dict-theme');
    if (saved === 'dark') return true;
    if (saved === 'light') return false;
  } catch {
    // ignore storage errors
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function readInitialZhScript(): ChineseScript {
  try {
    return localStorage.getItem('dict-zh-script') === 'traditional' ? 'traditional' : 'simplified';
  } catch {
    return 'simplified';
  }
}

function readInitialToneColors(): boolean {
  try {
    return localStorage.getItem('dict-tone-colors') !== '0';
  } catch {
    return true;
  }
}

function parseHashEntryId(): number | null {
  const match = /^#entry\/(\d+)$/.exec(window.location.hash);
  if (!match) return null;
  const id = Number(match[1]);
  return Number.isInteger(id) && id > 0 ? id : null;
}

export default function App() {
  // Active workspace view ('dictionary' | 'translate')
  const [activeView, setActiveView] = useState<AppView>(() =>
    window.location.hash === '#translate' ? 'translate' : 'dictionary',
  );

  // Preferences
  const [darkMode, setDarkMode] = useState<boolean>(readInitialDarkMode);
  const [zhScript, setZhScript] = useState<ChineseScript>(readInitialZhScript);
  const [toneColors, setToneColors] = useState<boolean>(readInitialToneColors);

  // Search & Filter state
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [langFilter, setLangFilter] = useState<LangFilter>('all');
  const [sidebarMode, setSidebarMode] = useState<SidebarMode>('browse');
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Search results state
  const [searchResults, setSearchResults] = useState<EntrySummary[]>([]);
  const [searchTotal, setSearchTotal] = useState(0);
  const [detectedScript, setDetectedScript] = useState<
    'cyrillic' | 'hanzi' | 'latin' | 'mixed' | null
  >(null);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchLoadingMore, setSearchLoadingMore] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  // Browse state
  const [browseLang, setBrowseLang] = useState<Lang>('ru');
  const [browseMode, setBrowseMode] = useState<BrowseMode>('popular');
  const [browsePrefix, setBrowsePrefix] = useState('');
  const [browsePos, setBrowsePos] = useState('');
  const [browseRandomNonce, setBrowseRandomNonce] = useState(0);
  const [browseResults, setBrowseResults] = useState<EntrySummary[]>([]);
  const [browseHasMore, setBrowseHasMore] = useState(false);
  const [browseLoading, setBrowseLoading] = useState(false);
  const [browseLoadingMore, setBrowseLoadingMore] = useState(false);
  const [browseError, setBrowseError] = useState<string | null>(null);

  // Selected entry & navigation history stack (single atomic state)
  const [nav, setNav] = useState<{ stack: number[]; index: number }>({
    stack: [],
    index: -1,
  });
  const [currentEntry, setCurrentEntry] = useState<EntryDetail | null>(null);
  const [entryLoading, setEntryLoading] = useState(false);
  const [entryError, setEntryError] = useState<string | null>(null);
  const [isRandomLoading, setIsRandomLoading] = useState(false);

  // Stats, Bookmarks, History
  const [stats, setStats] = useState<StatsResponse | null>(null);
  const [bookmarks, setBookmarks] = useState<BookmarkItem[]>([]);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('bookmarks');

  // TTS state
  const [ttsState, setTtsState] = useState<TtsState>('idle');
  const audioRef = useRef<HTMLAudioElement | null>(null);

  // Graceful shutdown state
  const [isQuitting, setIsQuitting] = useState(false);
  const [stoppedInfo, setStoppedInfo] = useState<{ unloadedModels: string[] } | null>(null);

  const selectedEntryId = nav.index >= 0 ? (nav.stack[nav.index] ?? null) : null;
  const effectiveSidebarMode: SidebarMode = debouncedQuery.trim() ? 'search' : sidebarMode;
  const activeList = effectiveSidebarMode === 'search' ? searchResults : browseResults;

  // Sync dark mode class & localStorage
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      localStorage.setItem('dict-theme', darkMode ? 'dark' : 'light');
    } catch {
      // ignore
    }
  }, [darkMode]);

  useEffect(() => {
    try {
      localStorage.setItem('dict-zh-script', zhScript);
    } catch {
      // ignore
    }
  }, [zhScript]);

  useEffect(() => {
    try {
      localStorage.setItem('dict-tone-colors', toneColors ? '1' : '0');
    } catch {
      // ignore
    }
  }, [toneColors]);

  // Debounce search query (~120ms)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [query]);

  // Load initial stats, bookmarks, history, and hash entry
  useEffect(() => {
    fetchStats().then(setStats).catch(() => {});
    fetchBookmarks().then(setBookmarks).catch(() => {});
    fetchHistory().then(setHistory).catch(() => {});

    const hashId = parseHashEntryId();
    if (hashId) {
      setNav({ stack: [hashId], index: 0 });
    }
  }, []);

  // Push entry ID onto navigation stack atomically
  const openEntryById = useCallback((id: number) => {
    setNav((prev) => {
      if (prev.index >= 0 && prev.stack[prev.index] === id) return prev;
      const nextStack = prev.stack.slice(0, prev.index + 1);
      nextStack.push(id);
      return { stack: nextStack, index: nextStack.length - 1 };
    });
    if (window.location.hash !== `#entry/${id}`) {
      window.history.replaceState(null, '', `#entry/${id}`);
    }
  }, []);

  // Fetch entry detail whenever selectedEntryId changes
  useEffect(() => {
    if (selectedEntryId === null) {
      setCurrentEntry(null);
      setEntryError(null);
      return;
    }

    const controller = new AbortController();
    setEntryLoading(true);
    setEntryError(null);

    fetchEntry(selectedEntryId, controller.signal)
      .then((detail) => {
        setCurrentEntry(detail);
        setEntryLoading(false);

        // Record visit in history
        const previewGloss = detail.senses[0]?.glosses[0] ?? '';
        void recordHistory({
          entryId: detail.id,
          lang: detail.lang,
          headword: detail.headword,
          displayHeadword: detail.displayHeadword,
          pinyin: detail.pinyin,
          previewGloss,
        })
          .then(() => fetchHistory())
          .then(setHistory)
          .catch(() => {});
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setEntryError(err instanceof Error ? err.message : 'Failed to load entry');
        setEntryLoading(false);
      });

    return () => controller.abort();
  }, [selectedEntryId]);

  // Search effect
  useEffect(() => {
    const trimmed = debouncedQuery.trim();
    if (!trimmed) {
      setSearchResults([]);
      setSearchTotal(0);
      setDetectedScript(null);
      setSearchError(null);
      return;
    }

    const controller = new AbortController();
    setSearchLoading(true);
    setSearchError(null);

    searchEntries(trimmed, langFilter, undefined, PAGE_SIZE, 0, controller.signal)
      .then((res) => {
        setSearchResults(res.results);
        setSearchTotal(res.total);
        setDetectedScript(res.detectedScript);
        setSearchLoading(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setSearchError(err instanceof Error ? err.message : 'Search failed');
        setSearchLoading(false);
      });

    return () => controller.abort();
  }, [debouncedQuery, langFilter]);

  // Browse effect
  useEffect(() => {
    const controller = new AbortController();
    setBrowseLoading(true);
    setBrowseError(null);

    browseEntries({
      lang: browseLang,
      mode: browseMode,
      prefix: browseMode === 'alpha' ? browsePrefix : undefined,
      pos: browseMode === 'pos' ? browsePos : undefined,
      limit: PAGE_SIZE,
      offset: 0,
      signal: controller.signal,
    })
      .then((res) => {
        setBrowseResults(res.results);
        setBrowseHasMore(res.hasMore);
        setBrowseLoading(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setBrowseError(err instanceof Error ? err.message : 'Failed to load entries');
        setBrowseLoading(false);
      });

    return () => controller.abort();
  }, [browseLang, browseMode, browsePrefix, browsePos, browseRandomNonce]);

  const handleLoadMore = useCallback(async () => {
    if (effectiveSidebarMode === 'search') {
      if (searchLoadingMore || searchResults.length >= searchTotal) return;
      setSearchLoadingMore(true);
      try {
        const res = await searchEntries(
          debouncedQuery.trim(),
          langFilter,
          undefined,
          PAGE_SIZE,
          searchResults.length,
        );
        setSearchResults((prev) => [...prev, ...res.results]);
        setSearchTotal(res.total);
      } catch {
        // ignore transient load-more errors
      } finally {
        setSearchLoadingMore(false);
      }
    } else {
      if (browseLoadingMore || !browseHasMore) return;
      setBrowseLoadingMore(true);
      try {
        const res = await browseEntries({
          lang: browseLang,
          mode: browseMode,
          prefix: browseMode === 'alpha' ? browsePrefix : undefined,
          pos: browseMode === 'pos' ? browsePos : undefined,
          limit: PAGE_SIZE,
          offset: browseResults.length,
        });
        setBrowseResults((prev) => [...prev, ...res.results]);
        setBrowseHasMore(res.hasMore);
      } catch {
        // ignore
      } finally {
        setBrowseLoadingMore(false);
      }
    }
  }, [
    effectiveSidebarMode,
    searchLoadingMore,
    searchResults.length,
    searchTotal,
    debouncedQuery,
    langFilter,
    browseLoadingMore,
    browseHasMore,
    browseLang,
    browseMode,
    browsePrefix,
    browsePos,
    browseResults.length,
  ]);

  const handleLookupWord = useCallback(
    async (lang: Lang, word: string) => {
      const clean = word.trim();
      if (!clean) return;
      try {
        const found = await lookupEntry(lang, clean);
        if (found) {
          openEntryById(found.id);
          return;
        }
      } catch {
        // Fall through to search
      }
      setLangFilter(lang);
      setQuery(clean);
      setDebouncedQuery(clean);
    },
    [openEntryById],
  );

  const handleQuickSearch = useCallback(
    async (q: string) => {
      setLangFilter('all');
      setQuery(q);
      setDebouncedQuery(q);
      try {
        const res = await searchEntries(q, 'all', undefined, PAGE_SIZE, 0);
        setSearchResults(res.results);
        setSearchTotal(res.total);
        setDetectedScript(res.detectedScript);
        if (res.results[0]) {
          openEntryById(res.results[0].id);
        }
      } catch {
        // search effect will handle
      }
    },
    [openEntryById],
  );

  const handleRandomEntry = useCallback(async () => {
    setIsRandomLoading(true);
    try {
      const langs: Lang[] = ['ru', 'en', 'zh'];
      const targetLang: Lang =
        langFilter !== 'all'
          ? langFilter
          : langs[Math.floor(Math.random() * langs.length)];
      const res = await browseEntries({
        lang: targetLang,
        mode: 'random',
        limit: 1,
      });
      if (res.results[0]) {
        openEntryById(res.results[0].id);
      }
    } catch {
      // ignore
    } finally {
      setIsRandomLoading(false);
    }
  }, [langFilter, openEntryById]);

  const handleToggleBookmark = useCallback(async (entry: EntryDetail) => {
    try {
      if (entry.bookmarked) {
        await removeBookmark(entry.id);
        setCurrentEntry((prev) => (prev && prev.id === entry.id ? { ...prev, bookmarked: false } : prev));
        setBookmarks((prev) => prev.filter((b) => b.entryId !== entry.id));
      } else {
        const previewGloss = entry.senses[0]?.glosses[0] ?? '';
        await saveBookmark({
          entryId: entry.id,
          lang: entry.lang,
          headword: entry.headword,
          displayHeadword: entry.displayHeadword,
          pinyin: entry.pinyin,
          previewGloss,
          note: entry.bookmarkNote ?? '',
        });
        setCurrentEntry((prev) => (prev && prev.id === entry.id ? { ...prev, bookmarked: true } : prev));
        const updated = await fetchBookmarks();
        setBookmarks(updated);
      }
    } catch {
      // ignore
    }
  }, []);

  const handleUpdateBookmarkNote = useCallback(async (item: BookmarkItem, note: string) => {
    await saveBookmark({
      entryId: item.entryId,
      lang: item.lang,
      headword: item.headword,
      displayHeadword: item.displayHeadword,
      pinyin: item.pinyin,
      previewGloss: item.previewGloss,
      note,
    });
    setBookmarks((prev) =>
      prev.map((b) => (b.entryId === item.entryId ? { ...b, note } : b)),
    );
    setCurrentEntry((prev) =>
      prev && prev.id === item.entryId ? { ...prev, bookmarkNote: note } : prev,
    );
  }, []);

  const handleDeleteBookmark = useCallback(async (entryId: number) => {
    await removeBookmark(entryId);
    setBookmarks((prev) => prev.filter((b) => b.entryId !== entryId));
    setCurrentEntry((prev) =>
      prev && prev.id === entryId ? { ...prev, bookmarked: false } : prev,
    );
  }, []);

  const handleClearHistory = useCallback(async () => {
    await clearHistory();
    setHistory([]);
  }, []);

  // Audio playback with server TTS + Web Speech API fallback
  const handleSpeak = useCallback((lang: Lang, text: string) => {
    if (!text) return;

    // Stop any previous audio
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }

    const speakFallback = () => {
      if (!('speechSynthesis' in window)) {
        setTtsState('idle');
        return;
      }
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = SPEECH_LOCALE[lang];
      utter.onstart = () => setTtsState('playing');
      utter.onend = () => setTtsState('idle');
      utter.onerror = () => setTtsState('idle');
      setTtsState('playing');
      window.speechSynthesis.speak(utter);
    };

    setTtsState('loading');
    const audio = new Audio(getTtsUrl(lang, text));
    audioRef.current = audio;

    audio.onplaying = () => setTtsState('playing');
    audio.onended = () => setTtsState('idle');
    audio.onerror = () => {
      if (audioRef.current === audio) {
        speakFallback();
      }
    };

    audio.play().catch(() => {
      if (audioRef.current === audio) {
        speakFallback();
      }
    });
  }, []);

  const canGoBack = nav.index > 0;
  const canGoForward = nav.index >= 0 && nav.index < nav.stack.length - 1;

  const handleGoBack = useCallback(() => {
    setNav((prev) => {
      if (prev.index <= 0) return prev;
      const nextIndex = prev.index - 1;
      const id = prev.stack[nextIndex];
      if (id) window.history.replaceState(null, '', `#entry/${id}`);
      return { ...prev, index: nextIndex };
    });
  }, []);

  const handleGoForward = useCallback(() => {
    setNav((prev) => {
      if (prev.index < 0 || prev.index >= prev.stack.length - 1) return prev;
      const nextIndex = prev.index + 1;
      const id = prev.stack[nextIndex];
      if (id) window.history.replaceState(null, '', `#entry/${id}`);
      return { ...prev, index: nextIndex };
    });
  }, []);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditable =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target?.isContentEditable;
      const isSearchInput = target === searchInputRef.current;

      // ⌘K / Ctrl+K -> focus search
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      // / -> focus search when not editing
      if (e.key === '/' && !isEditable && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      // Esc -> close drawer or blur search
      if (e.key === 'Escape') {
        if (drawerOpen) {
          e.preventDefault();
          setDrawerOpen(false);
        } else if (isSearchInput) {
          searchInputRef.current?.blur();
        }
        return;
      }

      // ⌘[ / ⌘] -> back / forward
      if (e.metaKey && e.key === '[') {
        e.preventDefault();
        handleGoBack();
        return;
      }
      if (e.metaKey && e.key === ']') {
        e.preventDefault();
        handleGoForward();
        return;
      }

      // ⌘D -> bookmark current entry
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'd') {
        if (currentEntry) {
          e.preventDefault();
          void handleToggleBookmark(currentEntry);
        }
        return;
      }

      // Enter in search input -> open top search result
      if (e.key === 'Enter' && isSearchInput && !drawerOpen) {
        const first = activeList[0];
        if (first) {
          e.preventDefault();
          openEntryById(first.id);
        }
        return;
      }

      // R (when not typing) -> random word (leaves ⌘R free for browser reload)
      if (
        e.key.toLowerCase() === 'r' &&
        !isEditable &&
        !drawerOpen &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey
      ) {
        e.preventDefault();
        void handleRandomEntry();
        return;
      }

      // ⌘P -> pronounce current entry
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'p') {
        if (currentEntry) {
          e.preventDefault();
          handleSpeak(currentEntry.lang, currentEntry.headword);
        }
        return;
      }

      // ↑ / ↓ -> navigate sidebar list
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !drawerOpen && (!isEditable || isSearchInput)) {
        if (activeList.length === 0) return;
        e.preventDefault();
        const currentIdx = activeList.findIndex((item) => item.id === selectedEntryId);
        let nextIdx: number;
        if (e.key === 'ArrowDown') {
          nextIdx = currentIdx < 0 ? 0 : Math.min(activeList.length - 1, currentIdx + 1);
        } else {
          nextIdx = currentIdx <= 0 ? 0 : currentIdx - 1;
        }
        const nextItem = activeList[nextIdx];
        if (nextItem) {
          openEntryById(nextItem.id);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    drawerOpen,
    handleGoBack,
    handleGoForward,
    currentEntry,
    handleToggleBookmark,
    handleRandomEntry,
    handleSpeak,
    activeList,
    selectedEntryId,
    openEntryById,
  ]);

  const handleViewChange = useCallback((view: AppView) => {
    setActiveView(view);
    if (view === 'translate') {
      window.history.replaceState(null, '', '#translate');
    } else if (selectedEntryId) {
      window.history.replaceState(null, '', `#entry/${selectedEntryId}`);
    } else {
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, [selectedEntryId]);

  const handleQuit = useCallback(async () => {
    if (isQuitting) return;
    setIsQuitting(true);
    try {
      const res = await shutdownServer();
      setStoppedInfo({ unloadedModels: res.unloadedModels ?? [] });
    } catch {
      setStoppedInfo({ unloadedModels: [] });
    } finally {
      setIsQuitting(false);
    }
  }, [isQuitting]);

  if (stoppedInfo) {
    return (
      <div className="flex h-screen flex-col items-center justify-center bg-[#fbfbfa] px-6 text-center text-stone-900 dark:bg-[#111214] dark:text-stone-100">
        <div className="max-w-md space-y-3 rounded-2xl border border-stone-200/90 bg-white p-8 shadow-sm dark:border-stone-800 dark:bg-[#17181c]">
          <h1 className="text-xl font-semibold tracking-tight">Dictionary Stopped</h1>
          <p className="text-[14px] text-stone-600 dark:text-stone-400">
            The local server has shut down cleanly and all resources have been released.
            {stoppedInfo.unloadedModels.length > 0 && (
              <> Unloaded Ollama models: <span className="font-mono text-stone-800 dark:text-stone-200">{stoppedInfo.unloadedModels.join(', ')}</span>.</>
            )}
          </p>
          <p className="pt-1 text-[12.5px] text-stone-400 dark:text-stone-500">
            You can close this browser tab. Run <code className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-stone-700 dark:bg-stone-800 dark:text-stone-300">./dict</code> to start again.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#fbfbfa] text-stone-900 dark:bg-[#111214] dark:text-stone-100">
      <TopBar
        activeView={activeView}
        onViewChange={handleViewChange}
        query={query}
        onQueryChange={(val) => {
          setQuery(val);
          if (val.trim()) setSidebarMode('search');
        }}
        searchInputRef={searchInputRef}
        langFilter={langFilter}
        onLangFilterChange={(lang) => {
          setLangFilter(lang);
          if (lang !== 'all') {
            setBrowseLang(lang);
          }
        }}
        zhScript={zhScript}
        onZhScriptToggle={() =>
          setZhScript((prev) => (prev === 'simplified' ? 'traditional' : 'simplified'))
        }
        toneColors={toneColors}
        onToneColorsToggle={() => setToneColors((prev) => !prev)}
        sidebarMode={effectiveSidebarMode}
        onBrowseClick={() => {
          setActiveView('dictionary');
          setQuery('');
          setDebouncedQuery('');
          setSidebarMode('browse');
        }}
        bookmarkCount={bookmarks.length}
        onOpenBookmarks={() => {
          setDrawerTab('bookmarks');
          setDrawerOpen(true);
        }}
        onOpenHistory={() => {
          setDrawerTab('history');
          setDrawerOpen(true);
        }}
        onRandomClick={() => void handleRandomEntry()}
        isRandomLoading={isRandomLoading}
        darkMode={darkMode}
        onToggleDarkMode={() => setDarkMode((prev) => !prev)}
        onQuitClick={() => void handleQuit()}
        isQuitting={isQuitting}
        onLogoClick={() => {
          setActiveView('dictionary');
          setQuery('');
          setDebouncedQuery('');
          setSidebarMode('browse');
          setNav({ stack: [], index: -1 });
          setCurrentEntry(null);
          window.history.replaceState(null, '', window.location.pathname);
        }}
      />

      {activeView === 'translate' ? (
        <TranslatePage
          onSpeak={handleSpeak}
          ttsState={ttsState}
          toneColors={toneColors}
          onOpenDictionaryEntry={(id) => {
            setActiveView('dictionary');
            openEntryById(id);
          }}
          onLookupDictionaryWord={(lang, word) => {
            setActiveView('dictionary');
            void handleLookupWord(lang, word);
          }}
        />
      ) : (
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <SidebarList
          mode={effectiveSidebarMode}
          query={debouncedQuery}
          detectedScript={detectedScript}
          searchTotal={searchTotal}
          browseLang={browseLang}
          onBrowseLangChange={(lang) => {
            setBrowseLang(lang);
            setBrowsePrefix('');
          }}
          browseMode={browseMode}
          onBrowseModeChange={(mode) => {
            setBrowseMode(mode);
            if (mode === 'random') {
              setBrowseRandomNonce((n) => n + 1);
            }
          }}
          browsePrefix={browsePrefix}
          onBrowsePrefixChange={setBrowsePrefix}
          browsePos={browsePos}
          onBrowsePosChange={setBrowsePos}
          onRefreshRandom={() => setBrowseRandomNonce((n) => n + 1)}
          items={activeList}
          selectedId={selectedEntryId}
          onSelectEntry={(entry) => openEntryById(entry.id)}
          loading={effectiveSidebarMode === 'search' ? searchLoading : browseLoading}
          loadingMore={effectiveSidebarMode === 'search' ? searchLoadingMore : browseLoadingMore}
          hasMore={
            effectiveSidebarMode === 'search'
              ? searchResults.length < searchTotal
              : browseHasMore
          }
          onLoadMore={() => void handleLoadMore()}
          error={effectiveSidebarMode === 'search' ? searchError : browseError}
          zhScript={zhScript}
          toneColors={toneColors}
        />

        <EntryView
          entry={currentEntry}
          loading={entryLoading}
          error={entryError}
          stats={stats}
          canGoBack={canGoBack}
          canGoForward={canGoForward}
          onGoBack={handleGoBack}
          onGoForward={handleGoForward}
          onJumpToEntryId={openEntryById}
          onLookupWord={(lang, word) => void handleLookupWord(lang, word)}
          onQuickSearch={(q) => void handleQuickSearch(q)}
          onToggleBookmark={(entry) => void handleToggleBookmark(entry)}
          onSpeak={handleSpeak}
          ttsState={ttsState}
          zhScript={zhScript}
          toneColors={toneColors}
        />
      </div>
      )}

      <BookmarksPanel
        open={drawerOpen}
        tab={drawerTab}
        onTabChange={setDrawerTab}
        onClose={() => setDrawerOpen(false)}
        bookmarks={bookmarks}
        history={history}
        onSelectEntryId={openEntryById}
        onUpdateNote={handleUpdateBookmarkNote}
        onDeleteBookmark={handleDeleteBookmark}
        onClearHistory={handleClearHistory}
        toneColors={toneColors}
      />
    </div>
  );
}
