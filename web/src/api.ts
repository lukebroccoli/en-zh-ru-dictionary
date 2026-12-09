import type {
  BookmarkItem,
  BrowseMode,
  BrowseResponse,
  EntryDetail,
  HistoryItem,
  Lang,
  SearchResponse,
  StatsResponse,
  TranslateModelsResponse,
  TranslateRequest,
  TranslateResponse,
} from '@shared/types';

export interface BrowseParams {
  lang: Lang;
  mode: BrowseMode;
  prefix?: string;
  pos?: string;
  limit?: number;
  offset?: number;
  signal?: AbortSignal;
}

export interface SaveBookmarkPayload {
  entryId: number;
  lang: Lang;
  headword: string;
  displayHeadword: string;
  pinyin: string | null;
  previewGloss: string;
  note?: string;
}

export interface RecordHistoryPayload {
  entryId: number;
  lang: Lang;
  headword: string;
  displayHeadword: string;
  pinyin: string | null;
  previewGloss: string;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...init?.headers,
    },
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(text || `Request failed (${res.status})`);
  }

  return (await res.json()) as T;
}

export async function fetchStats(): Promise<StatsResponse> {
  return requestJson<StatsResponse>('/api/stats');
}

export async function searchEntries(
  q: string,
  lang?: Lang | 'all',
  pos?: string,
  limit = 40,
  offset = 0,
  signal?: AbortSignal,
): Promise<SearchResponse> {
  const params = new URLSearchParams();
  params.set('q', q);
  if (lang && lang !== 'all') params.set('lang', lang);
  if (pos) params.set('pos', pos);
  params.set('limit', String(limit));
  params.set('offset', String(offset));
  return requestJson<SearchResponse>(`/api/search?${params.toString()}`, { signal });
}

export async function fetchEntry(id: number, signal?: AbortSignal): Promise<EntryDetail> {
  return requestJson<EntryDetail>(`/api/entry/${id}`, { signal });
}

export async function lookupEntry(lang: Lang, word: string): Promise<EntryDetail | null> {
  const params = new URLSearchParams({ lang, word });
  const res = await fetch(`/api/lookup?${params.toString()}`, {
    headers: { Accept: 'application/json' },
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`Lookup failed (${res.status})`);
  }
  const data = (await res.json()) as EntryDetail | { entry: EntryDetail | null } | null;
  if (!data) return null;
  if (typeof data === 'object' && 'entry' in data) {
    return data.entry;
  }
  return data;
}

export async function browseEntries(params: BrowseParams): Promise<BrowseResponse> {
  const query = new URLSearchParams();
  query.set('lang', params.lang);
  query.set('mode', params.mode);
  if (params.prefix) query.set('prefix', params.prefix);
  if (params.pos) query.set('pos', params.pos);
  if (params.limit !== undefined) query.set('limit', String(params.limit));
  if (params.offset !== undefined) query.set('offset', String(params.offset));
  return requestJson<BrowseResponse>(`/api/browse?${query.toString()}`, {
    signal: params.signal,
  });
}

export async function fetchBookmarks(): Promise<BookmarkItem[]> {
  const data = await requestJson<BookmarkItem[] | { items: BookmarkItem[] }>('/api/bookmarks');
  return Array.isArray(data) ? data : data.items;
}

export async function saveBookmark(payload: SaveBookmarkPayload): Promise<BookmarkItem | { ok: boolean }> {
  return requestJson<BookmarkItem | { ok: boolean }>('/api/bookmarks', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function removeBookmark(entryId: number): Promise<void> {
  await requestJson<{ ok?: boolean }>(`/api/bookmarks/${entryId}`, {
    method: 'DELETE',
  });
}

export async function fetchHistory(): Promise<HistoryItem[]> {
  const data = await requestJson<HistoryItem[] | { items: HistoryItem[] }>('/api/history');
  return Array.isArray(data) ? data : data.items;
}

export async function recordHistory(payload: RecordHistoryPayload): Promise<void> {
  await requestJson<{ ok?: boolean }>('/api/history', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function clearHistory(): Promise<void> {
  await requestJson<{ ok?: boolean }>('/api/history', {
    method: 'DELETE',
  });
}

export function getTtsUrl(lang: Lang, text: string): string {
  const params = new URLSearchParams({ lang, text });
  return `/api/tts?${params.toString()}`;
}

export function getAnkiExportUrl(): string {
  return '/api/export/anki';
}

export async function fetchTranslateModels(): Promise<TranslateModelsResponse> {
  return requestJson<TranslateModelsResponse>('/api/translate/models');
}

export async function translateTextApi(
  payload: TranslateRequest,
  signal?: AbortSignal,
): Promise<TranslateResponse> {
  return requestJson<TranslateResponse>('/api/translate', {
    method: 'POST',
    body: JSON.stringify(payload),
    signal,
  });
}

export async function shutdownServer(): Promise<{ ok: boolean; unloadedModels: string[] }> {
  return requestJson<{ ok: boolean; unloadedModels: string[] }>('/api/shutdown', {
    method: 'POST',
  });
}
