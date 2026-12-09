import { useState } from 'react';
import { Bookmark, Check, Clock, Download, Trash2, X } from 'lucide-react';
import type { BookmarkItem, HistoryItem } from '@shared/types';
import { getAnkiExportUrl } from '../api';
import {
  LANG_META,
  formatRelativeTime,
  renderPinyin,
  renderStressedRussian,
} from '../utils/typography';

export type DrawerTab = 'bookmarks' | 'history';

interface BookmarksPanelProps {
  open: boolean;
  tab: DrawerTab;
  onTabChange: (tab: DrawerTab) => void;
  onClose: () => void;
  bookmarks: BookmarkItem[];
  history: HistoryItem[];
  onSelectEntryId: (entryId: number) => void;
  onUpdateNote: (item: BookmarkItem, note: string) => Promise<void>;
  onDeleteBookmark: (entryId: number) => Promise<void>;
  onClearHistory: () => Promise<void>;
  toneColors: boolean;
}

function BookmarkCard({
  item,
  onSelect,
  onSaveNote,
  onDelete,
  toneColors,
}: {
  item: BookmarkItem;
  onSelect: () => void;
  onSaveNote: (note: string) => Promise<void>;
  onDelete: () => Promise<void>;
  toneColors: boolean;
}) {
  const [note, setNote] = useState(item.note);
  const [savedFlash, setSavedFlash] = useState(false);
  const meta = LANG_META[item.lang];

  const handleCommitNote = async () => {
    if (note === item.note) return;
    await onSaveNote(note);
    setSavedFlash(true);
    window.setTimeout(() => setSavedFlash(false), 1200);
  };

  return (
    <div className="rounded-xl border border-stone-200/80 bg-white p-3 transition-shadow hover:shadow-xs dark:border-stone-800/80 dark:bg-[#1a1c20]">
      <div className="flex items-start justify-between gap-2">
        <button
          type="button"
          onClick={onSelect}
          className="min-w-0 flex-1 text-left"
        >
          <div className="flex items-baseline gap-2">
            <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${meta.badgeClass}`}>
              {meta.shortLabel}
            </span>
            <span
              className={`truncate text-[15px] font-semibold text-stone-900 hover:text-indigo-600 dark:text-stone-100 dark:hover:text-indigo-400 ${
                item.lang === 'zh' ? 'font-zh' : ''
              }`}
            >
              {item.lang === 'ru' ? renderStressedRussian(item.displayHeadword) : item.displayHeadword}
            </span>
            {item.pinyin && (
              <span className="truncate text-[12px] text-stone-500 dark:text-stone-400">
                {renderPinyin(item.pinyin, toneColors)}
              </span>
            )}
          </div>
          {item.previewGloss && (
            <p className="mt-1 line-clamp-2 text-[12.5px] leading-snug text-stone-600 dark:text-stone-300">
              {item.previewGloss}
            </p>
          )}
        </button>

        <button
          type="button"
          onClick={() => void onDelete()}
          title="Remove bookmark"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-stone-400 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/50 dark:hover:text-rose-400"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Inline Editable Note */}
      <div className="mt-2.5 flex items-center gap-2">
        <input
          type="text"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onBlur={() => void handleCommitNote()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.currentTarget.blur();
            }
          }}
          placeholder="Add a personal study note…"
          className="w-full rounded-md border border-transparent bg-stone-100/80 px-2.5 py-1 text-[12px] text-stone-700 transition-colors placeholder:text-stone-400 focus:border-indigo-400/60 focus:bg-white focus:outline-none dark:bg-stone-800/70 dark:text-stone-200 dark:placeholder:text-stone-500 dark:focus:bg-[#141518]"
        />
        {savedFlash && (
          <span className="flex shrink-0 items-center gap-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
            <Check className="h-3 w-3" />
          </span>
        )}
      </div>
    </div>
  );
}

export function BookmarksPanel({
  open,
  tab,
  onTabChange,
  onClose,
  bookmarks,
  history,
  onSelectEntryId,
  onUpdateNote,
  onDeleteBookmark,
  onClearHistory,
  toneColors,
}: BookmarksPanelProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-stone-950/25 backdrop-blur-[2px] transition-opacity dark:bg-black/50"
        onClick={onClose}
      />

      {/* Drawer */}
      <div className="relative z-10 flex h-full w-full max-w-md flex-col border-l border-stone-200/80 bg-[#fbfbfa] shadow-2xl dark:border-stone-800/80 dark:bg-[#141518]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-stone-200/80 px-4 py-3 dark:border-stone-800/80">
          <div className="flex items-center gap-1 rounded-lg bg-stone-200/70 p-0.5 dark:bg-stone-800/80">
            <button
              type="button"
              onClick={() => onTabChange('bookmarks')}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1 text-[12.5px] font-medium transition-all ${
                tab === 'bookmarks'
                  ? 'bg-white text-stone-900 shadow-xs dark:bg-stone-700 dark:text-stone-50'
                  : 'text-stone-600 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-200'
              }`}
            >
              <Bookmark className="h-3.5 w-3.5" />
              Bookmarks
              <span className="text-[11px] text-stone-400 dark:text-stone-400">
                {bookmarks.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => onTabChange('history')}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1 text-[12.5px] font-medium transition-all ${
                tab === 'history'
                  ? 'bg-white text-stone-900 shadow-xs dark:bg-stone-700 dark:text-stone-50'
                  : 'text-stone-600 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-200'
              }`}
            >
              <Clock className="h-3.5 w-3.5" />
              History
              <span className="text-[11px] text-stone-400 dark:text-stone-400">
                {history.length}
              </span>
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close panel"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-stone-500 transition-colors hover:bg-stone-200/70 hover:text-stone-900 dark:text-stone-400 dark:hover:bg-stone-800 dark:hover:text-stone-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Sub-toolbar */}
        {tab === 'bookmarks' && bookmarks.length > 0 && (
          <div className="flex items-center justify-between border-b border-stone-200/70 bg-stone-100/50 px-4 py-2 dark:border-stone-800/70 dark:bg-stone-900/40">
            <span className="text-[12px] text-stone-500 dark:text-stone-400">
              Saved words with notes
            </span>
            <a
              href={getAnkiExportUrl()}
              download="trilingual-dictionary-anki.tsv"
              className="inline-flex items-center gap-1.5 rounded-lg bg-stone-900 px-2.5 py-1 text-[12px] font-medium text-white transition-colors hover:bg-stone-700 dark:bg-stone-100 dark:text-stone-900 dark:hover:bg-stone-300"
            >
              <Download className="h-3.5 w-3.5" />
              Export to Anki (.tsv)
            </a>
          </div>
        )}

        {tab === 'history' && history.length > 0 && (
          <div className="flex items-center justify-between border-b border-stone-200/70 bg-stone-100/50 px-4 py-2 dark:border-stone-800/70 dark:bg-stone-900/40">
            <span className="text-[12px] text-stone-500 dark:text-stone-400">
              Recently viewed entries
            </span>
            <button
              type="button"
              onClick={() => void onClearHistory()}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[12px] font-medium text-rose-600 transition-colors hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear History
            </button>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4">
          {tab === 'bookmarks' ? (
            bookmarks.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 text-center">
                <Bookmark className="h-8 w-8 text-stone-300 dark:text-stone-700" />
                <p className="mt-3 text-[14px] font-medium text-stone-600 dark:text-stone-300">
                  No bookmarks yet
                </p>
                <p className="mt-1 max-w-[240px] text-[12.5px] text-stone-400 dark:text-stone-500">
                  Press <kbd className="rounded border border-stone-300 px-1 py-0.5 text-[11px] dark:border-stone-700">⌘D</kbd> on any entry to save it here and export to Anki.
                </p>
              </div>
            ) : (
              <div className="flex flex-col gap-2.5">
                {bookmarks.map((item) => (
                  <BookmarkCard
                    key={item.entryId}
                    item={item}
                    toneColors={toneColors}
                    onSelect={() => {
                      onSelectEntryId(item.entryId);
                      onClose();
                    }}
                    onSaveNote={(note) => onUpdateNote(item, note)}
                    onDelete={() => onDeleteBookmark(item.entryId)}
                  />
                ))}
              </div>
            )
          ) : history.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <Clock className="h-8 w-8 text-stone-300 dark:text-stone-700" />
              <p className="mt-3 text-[14px] font-medium text-stone-600 dark:text-stone-300">
                No history yet
              </p>
              <p className="mt-1 max-w-[240px] text-[12.5px] text-stone-400 dark:text-stone-500">
                Entries you inspect will appear here for quick jumping back.
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              {history.map((item) => {
                const meta = LANG_META[item.lang];
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelectEntryId(item.entryId);
                      onClose();
                    }}
                    className="group flex w-full items-start justify-between gap-2 rounded-lg border border-transparent px-3 py-2 text-left transition-colors hover:border-stone-200/80 hover:bg-white dark:hover:border-stone-800 dark:hover:bg-[#1a1c20]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline gap-2">
                        <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${meta.badgeClass}`}>
                          {meta.shortLabel}
                        </span>
                        <span
                          className={`truncate text-[14px] font-semibold text-stone-900 group-hover:text-indigo-600 dark:text-stone-100 dark:group-hover:text-indigo-400 ${
                            item.lang === 'zh' ? 'font-zh' : ''
                          }`}
                        >
                          {item.lang === 'ru'
                            ? renderStressedRussian(item.displayHeadword)
                            : item.displayHeadword}
                        </span>
                        {item.pinyin && (
                          <span className="truncate text-[12px] text-stone-500 dark:text-stone-400">
                            {renderPinyin(item.pinyin, toneColors)}
                          </span>
                        )}
                      </div>
                      {item.previewGloss && (
                        <p className="mt-0.5 line-clamp-1 text-[12px] text-stone-500 dark:text-stone-400">
                          {item.previewGloss}
                        </p>
                      )}
                    </div>
                    <span className="shrink-0 pt-0.5 text-[11px] text-stone-400 dark:text-stone-500">
                      {formatRelativeTime(item.visitedAt)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
