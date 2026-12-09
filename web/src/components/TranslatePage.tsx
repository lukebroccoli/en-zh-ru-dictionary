import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  BookOpen,
  Check,
  Clock,
  Copy,
  Loader2,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import type {
  Lang,
  TranslateModelsResponse,
  TranslateResponse,
  TranslateSourceLang,
} from '@shared/types';
import { fetchTranslateModels, translateTextApi } from '../api';
import { POS_DISPLAY, renderPinyin, renderStressedRussian } from '../utils/typography';
import type { TtsState } from './EntryView';

const MAX_CHARS = 5000;
const HISTORY_STORAGE_KEY = 'dict-translate-history-v1';
const MAX_LOCAL_HISTORY = 20;

const TARGET_LANGS: ReadonlyArray<{ code: Lang; label: string }> = [
  { code: 'en', label: 'English' },
  { code: 'ru', label: 'Russian' },
  { code: 'zh', label: 'Chinese (Simplified)' },
];

const LANG_SHORT_LABEL: Record<Lang, string> = {
  en: 'English',
  ru: 'Russian',
  zh: 'Chinese (Simplified)',
};

interface LocalTranslateHistoryItem {
  id: string;
  sourceLang: Lang;
  targetLang: Lang;
  sourceText: string;
  translation: string;
  transliteration: string | null;
  timestamp: number;
}

function loadHistory(): LocalTranslateHistoryItem[] {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LocalTranslateHistoryItem[]) : [];
  } catch {
    return [];
  }
}

function saveHistory(items: LocalTranslateHistoryItem[]): void {
  try {
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(items.slice(0, MAX_LOCAL_HISTORY)));
  } catch {
    // ignore storage errors
  }
}

interface TranslatePageProps {
  onSpeak: (lang: Lang, text: string) => void;
  ttsState: TtsState;
  toneColors: boolean;
  onOpenDictionaryEntry: (id: number) => void;
  onLookupDictionaryWord: (lang: Lang, word: string) => void;
}

export function TranslatePage({
  onSpeak,
  ttsState,
  toneColors,
  onOpenDictionaryEntry,
  onLookupDictionaryWord,
}: TranslatePageProps) {
  const [sourceLang, setSourceLang] = useState<TranslateSourceLang>('auto');
  const [targetLang, setTargetLang] = useState<Lang>('zh');
  const [sourceText, setSourceText] = useState('');
  const [result, setResult] = useState<TranslateResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [speakingSide, setSpeakingSide] = useState<'source' | 'target' | null>(null);

  const [modelsInfo, setModelsInfo] = useState<TranslateModelsResponse | null>(null);
  const [selectedModel, setSelectedModel] = useState<string>(() => {
    try {
      return localStorage.getItem('dict-translate-model') ?? '';
    } catch {
      return '';
    }
  });
  const [history, setHistory] = useState<LocalTranslateHistoryItem[]>(loadHistory);
  const [showHistory, setShowHistory] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Load available local Ollama models once
  useEffect(() => {
    fetchTranslateModels()
      .then((info) => {
        setModelsInfo(info);
        setSelectedModel((prev) => {
          if (prev && info.models.includes(prev)) return prev;
          return info.defaultModel ?? '';
        });
      })
      .catch(() => {
        setModelsInfo({ available: false, defaultModel: null, models: [] });
      });
  }, []);

  useEffect(() => {
    if (ttsState === 'idle') setSpeakingSide(null);
  }, [ttsState]);

  // Auto-resize source textarea like Google Translate
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(168, Math.min(460, el.scrollHeight))}px`;
  }, [sourceText]);

  const runTranslate = useCallback(
    async (text: string, src: TranslateSourceLang, dst: Lang, model: string) => {
      const trimmed = text.trim();
      abortRef.current?.abort();

      if (!trimmed) {
        setResult(null);
        setError(null);
        setLoading(false);
        return;
      }

      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(true);
      setError(null);

      try {
        const res = await translateTextApi(
          {
            text: trimmed,
            sourceLang: src,
            targetLang: dst,
            model: model || undefined,
          },
          controller.signal,
        );

        setResult(res);
        setLoading(false);

        if (res.translation && res.detectedLang !== res.targetLang) {
          setHistory((prev) => {
            const next: LocalTranslateHistoryItem[] = [
              {
                id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                sourceLang: res.detectedLang,
                targetLang: res.targetLang,
                sourceText: res.sourceText,
                translation: res.translation,
                transliteration: res.transliteration,
                timestamp: Date.now(),
              },
              ...prev.filter(
                (item) =>
                  !(
                    item.sourceText === res.sourceText &&
                    item.sourceLang === res.detectedLang &&
                    item.targetLang === res.targetLang
                  ),
              ),
            ].slice(0, MAX_LOCAL_HISTORY);
            saveHistory(next);
            return next;
          });
        }
      } catch (err: unknown) {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'Translation failed');
        setLoading(false);
      }
    },
    [],
  );

  // Debounced auto-translate (420ms, matching Google Translate responsiveness)
  useEffect(() => {
    if (!sourceText.trim()) {
      abortRef.current?.abort();
      setResult(null);
      setError(null);
      setLoading(false);
      return;
    }

    const timer = window.setTimeout(() => {
      void runTranslate(sourceText, sourceLang, targetLang, selectedModel);
    }, 420);

    return () => window.clearTimeout(timer);
  }, [sourceText, sourceLang, targetLang, selectedModel, runTranslate]);

  const handleSelectSourceLang = (next: TranslateSourceLang) => {
    if (next !== 'auto' && next === targetLang) {
      // Auto-swap target just like Google Translate
      const fallbackTarget: Lang =
        sourceLang !== 'auto' ? sourceLang : next === 'en' ? 'zh' : 'en';
      setTargetLang(fallbackTarget);
    }
    setSourceLang(next);
  };

  const handleSelectTargetLang = (next: Lang) => {
    if (sourceLang !== 'auto' && next === sourceLang) {
      setSourceLang(targetLang);
    }
    setTargetLang(next);
  };

  const effectiveSourceLang: Lang =
    sourceLang !== 'auto' ? sourceLang : (result?.detectedLang ?? 'en');

  const handleSwap = () => {
    const resolvedSource: Lang =
      sourceLang !== 'auto'
        ? sourceLang
        : result?.detectedLang ?? (targetLang === 'en' ? 'zh' : 'en');
    if (resolvedSource === targetLang) return;

    const nextSource = targetLang;
    const nextTarget = resolvedSource;
    setSourceLang(nextSource);
    setTargetLang(nextTarget);

    if (result?.translation) {
      setSourceText(result.translation);
    }
  };

  const handleCopy = async () => {
    if (!result?.translation) return;
    try {
      await navigator.clipboard.writeText(result.translation);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleModelChange = (model: string) => {
    setSelectedModel(model);
    try {
      localStorage.setItem('dict-translate-model', model);
    } catch {
      // ignore
    }
  };

  const detectedLabel =
    sourceLang === 'auto' && result?.detectedLang && sourceText.trim()
      ? `${LANG_SHORT_LABEL[result.detectedLang]} - Detected`
      : 'Detect language';

  const dictEntry = result?.dictionaryEntry ?? null;
  const targetLinks = dictEntry ? dictEntry.links[targetLang] : [];

  return (
    <div className="flex-1 overflow-y-auto bg-white dark:bg-[#111214]">
      <div className="mx-auto max-w-[1260px] px-4 pt-6 pb-16 sm:px-8">
        {/* Google Translate Language Bar + Dual Card */}
        <div className="overflow-hidden rounded-xl border border-stone-200 bg-white shadow-[0_1px_4px_rgba(0,0,0,0.06)] dark:border-stone-800 dark:bg-[#17181c]">
          {/* Language Tabs Header */}
          <div className="grid grid-cols-[1fr_auto_1fr] items-center border-b border-stone-200 px-2 dark:border-stone-800">
            {/* Source Language Tabs */}
            <div className="flex items-center overflow-x-auto">
              <button
                type="button"
                onClick={() => handleSelectSourceLang('auto')}
                className={`relative shrink-0 px-3.5 py-3 text-[13.5px] font-medium transition-colors ${
                  sourceLang === 'auto'
                    ? 'text-[#1a73e8] dark:text-[#8ab4f8]'
                    : 'text-stone-600 hover:bg-stone-100/70 hover:text-stone-900 dark:text-stone-400 dark:hover:bg-stone-800/60 dark:hover:text-stone-200'
                }`}
              >
                {detectedLabel}
                {sourceLang === 'auto' && (
                  <span className="absolute right-2 bottom-0 left-2 h-[3px] rounded-t-full bg-[#1a73e8] dark:bg-[#8ab4f8]" />
                )}
              </button>

              {TARGET_LANGS.map((lang) => {
                const active = sourceLang === lang.code;
                return (
                  <button
                    key={lang.code}
                    type="button"
                    onClick={() => handleSelectSourceLang(lang.code)}
                    className={`relative shrink-0 px-3.5 py-3 text-[13.5px] font-medium transition-colors ${
                      active
                        ? 'text-[#1a73e8] dark:text-[#8ab4f8]'
                        : 'text-stone-600 hover:bg-stone-100/70 hover:text-stone-900 dark:text-stone-400 dark:hover:bg-stone-800/60 dark:hover:text-stone-200'
                    }`}
                  >
                    {lang.label}
                    {active && (
                      <span className="absolute right-2 bottom-0 left-2 h-[3px] rounded-t-full bg-[#1a73e8] dark:bg-[#8ab4f8]" />
                    )}
                  </button>
                );
              })}
            </div>

            {/* Centered Swap Button */}
            <div className="px-1">
              <button
                type="button"
                onClick={handleSwap}
                title="Swap languages"
                aria-label="Swap languages"
                className="flex h-9 w-9 items-center justify-center rounded-full text-stone-600 transition-colors hover:bg-stone-100 hover:text-stone-900 dark:text-stone-400 dark:hover:bg-stone-800 dark:hover:text-stone-100"
              >
                <ArrowLeftRight className="h-4 w-4" />
              </button>
            </div>

            {/* Target Language Tabs */}
            <div className="flex items-center overflow-x-auto">
              {TARGET_LANGS.map((lang) => {
                const active = targetLang === lang.code;
                return (
                  <button
                    key={lang.code}
                    type="button"
                    onClick={() => handleSelectTargetLang(lang.code)}
                    className={`relative shrink-0 px-3.5 py-3 text-[13.5px] font-medium transition-colors ${
                      active
                        ? 'text-[#1a73e8] dark:text-[#8ab4f8]'
                        : 'text-stone-600 hover:bg-stone-100/70 hover:text-stone-900 dark:text-stone-400 dark:hover:bg-stone-800/60 dark:hover:text-stone-200'
                    }`}
                  >
                    {lang.label}
                    {active && (
                      <span className="absolute right-2 bottom-0 left-2 h-[3px] rounded-t-full bg-[#1a73e8] dark:bg-[#8ab4f8]" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Dual Panes */}
          <div className="grid grid-cols-1 md:grid-cols-2">
            {/* Left Source Pane */}
            <div className="relative flex min-h-[240px] flex-col border-b border-stone-200 bg-white md:border-r md:border-b-0 dark:border-stone-800 dark:bg-[#17181c]">
              <div className="relative flex-1 px-5 pt-4 pb-2">
                <textarea
                  ref={textareaRef}
                  value={sourceText}
                  onChange={(e) => setSourceText(e.target.value.slice(0, MAX_CHARS))}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                      e.preventDefault();
                      void runTranslate(sourceText, sourceLang, targetLang, selectedModel);
                    }
                  }}
                  placeholder="Enter text"
                  spellCheck={false}
                  aria-label="Source text"
                  className={`w-full resize-none border-0 bg-transparent pr-8 text-[22px] leading-[1.45] text-stone-900 placeholder:text-stone-400 focus:ring-0 focus:outline-none dark:text-stone-100 dark:placeholder:text-stone-500 ${
                    effectiveSourceLang === 'zh' ? 'font-zh' : ''
                  }`}
                />

                {sourceText && (
                  <button
                    type="button"
                    onClick={() => {
                      setSourceText('');
                      setResult(null);
                      setError(null);
                      textareaRef.current?.focus();
                    }}
                    title="Clear source text"
                    aria-label="Clear source text"
                    className="absolute top-3.5 right-3 flex h-8 w-8 items-center justify-center rounded-full text-stone-500 transition-colors hover:bg-stone-100 hover:text-stone-800 dark:text-stone-400 dark:hover:bg-stone-800 dark:hover:text-stone-100"
                  >
                    <X className="h-5 w-5" />
                  </button>
                )}

                {result?.sourceTransliteration && sourceText.trim() && (
                  <div className="mt-1 text-[14px] text-stone-500 dark:text-stone-400">
                    {effectiveSourceLang === 'zh'
                      ? renderPinyin(result.sourceTransliteration, toneColors)
                      : result.sourceTransliteration}
                  </div>
                )}
              </div>

              {/* Source Bottom Bar */}
              <div className="flex items-center justify-between px-3.5 py-2.5">
                <div className="flex items-center gap-1">
                  {sourceText.trim() && (
                    <button
                      type="button"
                      onClick={() => {
                        setSpeakingSide('source');
                        onSpeak(effectiveSourceLang, sourceText.trim());
                      }}
                      title={`Listen (${LANG_SHORT_LABEL[effectiveSourceLang]})`}
                      aria-label="Listen to source text"
                      className="flex h-9 w-9 items-center justify-center rounded-full text-stone-600 transition-colors hover:bg-stone-100 hover:text-stone-900 dark:text-stone-400 dark:hover:bg-stone-800 dark:hover:text-stone-100"
                    >
                      {speakingSide === 'source' && ttsState === 'loading' ? (
                        <Loader2 className="h-4.5 w-4.5 animate-spin text-[#1a73e8] dark:text-[#8ab4f8]" />
                      ) : (
                        <Volume2
                          className={`h-4.5 w-4.5 ${
                            speakingSide === 'source' && ttsState === 'playing'
                              ? 'text-[#1a73e8] dark:text-[#8ab4f8]'
                              : ''
                          }`}
                        />
                      )}
                    </button>
                  )}
                </div>

                <span className="text-[12px] text-stone-400 tabular-nums dark:text-stone-500">
                  {sourceText.length.toLocaleString()} / {MAX_CHARS.toLocaleString()}
                </span>
              </div>
            </div>

            {/* Right Translation Pane */}
            <div className="relative flex min-h-[240px] flex-col bg-[#f5f5f5] dark:bg-[#1e2025]">
              <div className="flex-1 px-5 pt-4 pb-2">
                {loading && !result?.translation ? (
                  <div className="space-y-3 pt-1">
                    <div className="h-5 w-3/4 animate-pulse rounded bg-stone-200 dark:bg-stone-700" />
                    <div className="h-5 w-1/2 animate-pulse rounded bg-stone-200/80 dark:bg-stone-700/80" />
                  </div>
                ) : error ? (
                  <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[13.5px] text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
                    {error}
                  </div>
                ) : result?.translation ? (
                  <div className={loading ? 'opacity-60 transition-opacity' : ''}>
                    <div
                      className={`whitespace-pre-wrap text-[22px] leading-[1.45] text-stone-900 dark:text-stone-100 ${
                        targetLang === 'zh' ? 'font-zh' : ''
                      }`}
                    >
                      {result.translation}
                    </div>

                    {result.transliteration && (
                      <div className="mt-2 text-[14.5px] text-stone-600 dark:text-stone-400">
                        {targetLang === 'zh'
                          ? renderPinyin(result.transliteration, toneColors)
                          : result.transliteration}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="text-[22px] leading-[1.45] text-stone-400 select-none dark:text-stone-500">
                    Translation
                  </div>
                )}
              </div>

              {/* Target Bottom Bar */}
              <div className="flex items-center justify-between px-3.5 py-2.5">
                <div className="flex items-center gap-1">
                  {result?.translation && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setSpeakingSide('target');
                          onSpeak(targetLang, result.translation);
                        }}
                        title={`Listen (${LANG_SHORT_LABEL[targetLang]})`}
                        aria-label="Listen to translation"
                        className="flex h-9 w-9 items-center justify-center rounded-full text-stone-600 transition-colors hover:bg-stone-200/70 hover:text-stone-900 dark:text-stone-400 dark:hover:bg-stone-800 dark:hover:text-stone-100"
                      >
                        {speakingSide === 'target' && ttsState === 'loading' ? (
                          <Loader2 className="h-4.5 w-4.5 animate-spin text-[#1a73e8] dark:text-[#8ab4f8]" />
                        ) : (
                          <Volume2
                            className={`h-4.5 w-4.5 ${
                              speakingSide === 'target' && ttsState === 'playing'
                                ? 'text-[#1a73e8] dark:text-[#8ab4f8]'
                                : ''
                            }`}
                          />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleCopy()}
                        title="Copy translation"
                        aria-label="Copy translation"
                        className="flex h-9 w-9 items-center justify-center rounded-full text-stone-600 transition-colors hover:bg-stone-200/70 hover:text-stone-900 dark:text-stone-400 dark:hover:bg-stone-800 dark:hover:text-stone-100"
                      >
                        {copied ? (
                          <Check className="h-4.5 w-4.5 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <Copy className="h-4.5 w-4.5" />
                        )}
                      </button>
                    </>
                  )}
                </div>

                <div className="flex items-center gap-2 text-[12px] text-stone-500 dark:text-stone-400">
                  {loading && (
                    <span className="inline-flex items-center gap-1.5 text-[#1a73e8] dark:text-[#8ab4f8]">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Translating…
                    </span>
                  )}
                  {!loading && result?.engine === 'dictionary' && (
                    <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                      Dictionary fallback
                    </span>
                  )}
                  {copied && (
                    <span className="text-[12px] font-medium text-emerald-600 dark:text-emerald-400">
                      Copied
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Local Model & History Controls Bar */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 px-1 text-[12.5px] text-stone-500 dark:text-stone-400">
          <div className="flex items-center gap-2">
            <span
              className={`h-2 w-2 rounded-full ${
                modelsInfo?.available ? 'bg-emerald-500' : 'bg-amber-500'
              }`}
            />
            {modelsInfo?.available ? (
              <div className="flex items-center gap-2">
                <span>100% Local Ollama:</span>
                <select
                  value={selectedModel}
                  onChange={(e) => handleModelChange(e.target.value)}
                  aria-label="Local translation model"
                  className="rounded-md border border-stone-200 bg-white px-2 py-0.5 text-[12px] font-medium text-stone-700 focus:border-[#1a73e8] focus:outline-none dark:border-stone-700 dark:bg-[#17181c] dark:text-stone-200"
                >
                  {modelsInfo.models.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <span>Ollama offline (single-word local dictionary fallback active)</span>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowHistory((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-full border border-stone-200 bg-white px-3 py-1 text-[12.5px] font-medium text-stone-600 transition-colors hover:bg-stone-100 hover:text-stone-900 dark:border-stone-800 dark:bg-[#17181c] dark:text-stone-300 dark:hover:bg-stone-800"
          >
            <Clock className="h-3.5 w-3.5" />
            History ({history.length})
          </button>
        </div>

        {/* Google Translate-Style Bottom Dictionary Panel (when source matches a local dictionary entry) */}
        {dictEntry && (
          <div className="mt-6 overflow-hidden rounded-xl border border-stone-200 bg-white shadow-[0_1px_3px_rgba(0,0,0,0.04)] dark:border-stone-800 dark:bg-[#17181c]">
            <div className="grid grid-cols-1 divide-y divide-stone-200 md:grid-cols-2 md:divide-x md:divide-y-0 dark:divide-stone-800">
              {/* Left: Definitions of <word> */}
              <div className="p-5">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <h2 className="text-[14px] font-medium text-stone-600 dark:text-stone-300">
                    Definitions of{' '}
                    <span className="font-semibold text-stone-900 dark:text-stone-100">
                      {dictEntry.lang === 'ru'
                        ? renderStressedRussian(dictEntry.displayHeadword)
                        : dictEntry.displayHeadword}
                    </span>
                  </h2>
                  <button
                    type="button"
                    onClick={() => onOpenDictionaryEntry(dictEntry.id)}
                    className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[#1a73e8] hover:underline dark:text-[#8ab4f8]"
                  >
                    <BookOpen className="h-3.5 w-3.5" />
                    Full entry
                  </button>
                </div>

                <div className="mb-2 text-[12px] font-semibold tracking-wide text-[#1a73e8] uppercase dark:text-[#8ab4f8]">
                  {POS_DISPLAY[dictEntry.pos] ?? dictEntry.pos}
                </div>

                <ol className="space-y-2.5 text-[14px] text-stone-800 dark:text-stone-200">
                  {dictEntry.senses.slice(0, 4).map((sense, i) => (
                    <li key={i} className="flex gap-2.5">
                      <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-stone-200 text-[11px] font-medium text-stone-500 dark:border-stone-700 dark:text-stone-400">
                        {i + 1}
                      </span>
                      <div className="space-y-0.5">
                        <div>{sense.glosses.join('; ')}</div>
                        {sense.examples?.[0] && (
                          <div className="text-[12.5px] text-stone-500 italic dark:text-stone-400">
                            “{sense.examples[0].text}”
                            {sense.examples[0].translation
                              ? ` — ${sense.examples[0].translation}`
                              : ''}
                          </div>
                        )}
                      </div>
                    </li>
                  ))}
                </ol>
              </div>

              {/* Right: Translations of <word> */}
              <div className="p-5">
                <h2 className="mb-3 text-[14px] font-medium text-stone-600 dark:text-stone-300">
                  {LANG_SHORT_LABEL[targetLang]} translations of{' '}
                  <span className="font-semibold text-stone-900 dark:text-stone-100">
                    {dictEntry.displayHeadword}
                  </span>
                </h2>

                {targetLinks.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {targetLinks.slice(0, 12).map((link, idx) => (
                      <button
                        key={`${link.dstWord}-${idx}`}
                        type="button"
                        onClick={() => {
                          if (link.targetEntryId) {
                            onOpenDictionaryEntry(link.targetEntryId);
                          } else {
                            onLookupDictionaryWord(link.dstLang, link.dstWord);
                          }
                        }}
                        className="inline-flex items-baseline gap-1.5 rounded-lg border border-stone-200/90 bg-stone-50/80 px-3 py-1.5 text-left text-[13.5px] transition-colors hover:border-[#1a73e8]/50 hover:bg-[#1a73e8]/5 dark:border-stone-700 dark:bg-stone-800/60 dark:hover:border-[#8ab4f8]/50"
                      >
                        <span
                          className={`font-medium text-stone-900 dark:text-stone-100 ${
                            link.dstLang === 'zh' ? 'font-zh' : ''
                          }`}
                        >
                          {link.dstLang === 'ru'
                            ? renderStressedRussian(link.dstDisplay)
                            : link.dstDisplay}
                        </span>
                        {link.dstRoman && (
                          <span className="text-[12px] text-stone-500 dark:text-stone-400">
                            {link.dstRoman}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="text-[13px] text-stone-400 dark:text-stone-500">
                    No additional dictionary links in {LANG_SHORT_LABEL[targetLang]}.
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Recent Translations Drawer/Panel */}
        {showHistory && (
          <div className="mt-6 overflow-hidden rounded-xl border border-stone-200 bg-white dark:border-stone-800 dark:bg-[#17181c]">
            <div className="flex items-center justify-between border-b border-stone-200 px-5 py-3 dark:border-stone-800">
              <h2 className="text-[14px] font-semibold text-stone-800 dark:text-stone-100">
                Recent Translations
              </h2>
              {history.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setHistory([]);
                    saveHistory([]);
                  }}
                  className="inline-flex items-center gap-1 text-[12px] font-medium text-stone-500 hover:text-rose-600 dark:text-stone-400 dark:hover:text-rose-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Clear history
                </button>
              )}
            </div>

            {history.length === 0 ? (
              <div className="px-5 py-8 text-center text-[13px] text-stone-400 dark:text-stone-500">
                No recent translations yet.
              </div>
            ) : (
              <div className="divide-y divide-stone-100 dark:divide-stone-800/80">
                {history.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSourceLang(item.sourceLang);
                      setTargetLang(item.targetLang);
                      setSourceText(item.sourceText);
                    }}
                    className="flex w-full items-start justify-between gap-4 px-5 py-3 text-left transition-colors hover:bg-stone-50 dark:hover:bg-stone-800/50"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="mb-0.5 text-[11px] font-medium text-stone-400 dark:text-stone-500">
                        {LANG_SHORT_LABEL[item.sourceLang]} → {LANG_SHORT_LABEL[item.targetLang]}
                      </div>
                      <div className="truncate text-[14px] text-stone-800 dark:text-stone-200">
                        {item.sourceText}
                      </div>
                      <div className="truncate text-[14px] font-medium text-[#1a73e8] dark:text-[#8ab4f8]">
                        {item.translation}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
