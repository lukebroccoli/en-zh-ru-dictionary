import { randomUUID } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Lang } from '../shared/types';

const PREFERRED_VOICES: Record<Lang, string> = {
  ru: 'Milena',
  zh: 'Tingting',
  en: 'Samantha',
};

const LOCALE_PREFIX: Record<Lang, string> = {
  ru: 'ru_',
  zh: 'zh_',
  en: 'en_',
};

const MAX_TEXT_LENGTH = 200;
const MAX_CACHE_ENTRIES = 100;

interface VoiceEntry {
  name: string;
  locale: string;
}

const audioCache = new Map<string, Uint8Array>();
let installedVoicesPromise: Promise<VoiceEntry[]> | null = null;

async function loadInstalledVoices(): Promise<VoiceEntry[]> {
  try {
    const proc = Bun.spawn(['/usr/bin/say', '-v', '?'], {
      stdout: 'pipe',
      stderr: 'ignore',
    });
    const out = await new Response(proc.stdout).text();
    const exitCode = await proc.exited;
    if (exitCode !== 0) return [];

    const voices: VoiceEntry[] = [];
    for (const line of out.split('\n')) {
      const match = /^(.+?)\s+([a-z]{2}_[A-Z]{2})\s+#/.exec(line.trim());
      if (match) {
        voices.push({ name: match[1].trim(), locale: match[2] });
      }
    }
    return voices;
  } catch {
    return [];
  }
}

async function resolveVoice(lang: Lang): Promise<string | null> {
  if (!installedVoicesPromise) {
    installedVoicesPromise = loadInstalledVoices();
  }
  const voices = await installedVoicesPromise;
  if (voices.length === 0) return PREFERRED_VOICES[lang];

  const preferred = PREFERRED_VOICES[lang];
  if (voices.some((v) => v.name === preferred)) {
    return preferred;
  }

  const localeFallback = voices.find((v) => v.locale.startsWith(LOCALE_PREFIX[lang]));
  return localeFallback?.name ?? null;
}

export function sanitizeTtsText(raw: string): string {
  return raw
    .replace(/[\x00-\x1F\x7F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_TEXT_LENGTH);
}

function getCached(key: string): Uint8Array | null {
  const hit = audioCache.get(key);
  if (!hit) return null;
  // Refresh LRU order
  audioCache.delete(key);
  audioCache.set(key, hit);
  return hit;
}

function setCached(key: string, data: Uint8Array): void {
  if (audioCache.has(key)) {
    audioCache.delete(key);
  } else if (audioCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = audioCache.keys().next().value;
    if (oldestKey !== undefined) {
      audioCache.delete(oldestKey);
    }
  }
  audioCache.set(key, data);
}

async function runSay(voice: string | null, outPath: string, text: string): Promise<number> {
  const args = ['/usr/bin/say'];
  if (voice) {
    args.push('-v', voice);
  }
  args.push('--data-format=aac', '-o', outPath, '--', text);

  const proc = Bun.spawn(args, {
    stdout: 'ignore',
    stderr: 'pipe',
  });
  return proc.exited;
}

export async function synthesizeSpeech(
  lang: Lang,
  rawText: string,
): Promise<{ audio: Uint8Array; contentType: string }> {
  const text = sanitizeTtsText(rawText);
  if (!text) {
    throw new Error('Text must not be empty');
  }

  const cacheKey = `${lang}:${text}`;
  const cached = getCached(cacheKey);
  if (cached) {
    return { audio: cached, contentType: 'audio/mp4' };
  }

  const outPath = join(tmpdir(), `dict-tts-${randomUUID()}.m4a`);
  try {
    const voice = await resolveVoice(lang);
    let exitCode = await runSay(voice, outPath, text);
    if (exitCode !== 0 && voice !== null) {
      // Automatic fallback to default system voice if preferred voice fails
      exitCode = await runSay(null, outPath, text);
    }
    if (exitCode !== 0) {
      throw new Error(`/usr/bin/say failed with exit code ${exitCode}`);
    }

    const bytes = new Uint8Array(await Bun.file(outPath).arrayBuffer());
    setCached(cacheKey, bytes);
    return { audio: bytes, contentType: 'audio/mp4' };
  } finally {
    await unlink(outPath).catch(() => {});
  }
}
