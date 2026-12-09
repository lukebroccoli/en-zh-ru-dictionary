import { existsSync, mkdirSync, statSync, unlinkSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');
const DEFAULT_RAW_DIR = resolve(ROOT_DIR, 'data/raw');
const MIN_COMPLETE_BYTES = 1024 * 1024; // 1 MB

export interface DataSource {
  filename: string;
  url: string;
  label: string;
}

export const DATA_SOURCES: DataSource[] = [
  {
    filename: 'cedict.txt.gz',
    url: 'https://www.mdbg.net/chinese/export/cedict/cedict_1_0_ts_utf-8_mdbg.txt.gz',
    label: 'CC-CEDICT (Chinese-English)',
  },
  {
    filename: 'kaikki-ru.jsonl.gz',
    url: 'https://kaikki.org/dictionary/Russian/kaikki.org-dictionary-Russian.jsonl.gz',
    label: 'Kaikki/Wiktionary Russian',
  },
  {
    filename: 'kaikki-zh.jsonl.gz',
    url: 'https://kaikki.org/dictionary/Chinese/kaikki.org-dictionary-Chinese.jsonl.gz',
    label: 'Kaikki/Wiktionary Chinese',
  },
  {
    filename: 'kaikki-en.jsonl.gz',
    url: 'https://kaikki.org/dictionary/English/kaikki.org-dictionary-English.jsonl.gz',
    label: 'Kaikki/Wiktionary English',
  },
];

function formatMB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function parseArgs(argv: string[]): { force: boolean; outDir: string } {
  let force = false;
  let outDir = DEFAULT_RAW_DIR;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--force' || arg === '-f') {
      force = true;
    } else if (arg.startsWith('--out-dir=')) {
      outDir = resolve(arg.slice('--out-dir='.length));
    } else if (arg === '--out-dir' && argv[i + 1]) {
      outDir = resolve(argv[++i]);
    }
  }

  return { force, outDir };
}

export async function downloadAll(options: { force?: boolean; outDir?: string } = {}): Promise<void> {
  const force = options.force ?? false;
  const outDir = options.outDir ?? DEFAULT_RAW_DIR;

  mkdirSync(outDir, { recursive: true });
  console.log(`[download] Target directory: ${outDir}`);
  if (force) {
    console.log('[download] --force enabled: re-downloading all files');
  }

  for (let i = 0; i < DATA_SOURCES.length; i++) {
    const src = DATA_SOURCES[i];
    const destPath = resolve(outDir, src.filename);
    const prefix = `[download ${i + 1}/${DATA_SOURCES.length}]`;

    if (existsSync(destPath)) {
      const size = statSync(destPath).size;
      if (!force && size > MIN_COMPLETE_BYTES) {
        console.log(`${prefix} Skipping ${src.filename} (${formatMB(size)} already present)`);
        continue;
      }
      if (force) {
        unlinkSync(destPath);
      } else {
        console.log(`${prefix} Resuming partial ${src.filename} (${formatMB(size)})...`);
      }
    }

    console.log(`${prefix} Downloading ${src.label}`);
    console.log(`          ${src.url} -> ${destPath}`);
    const t0 = performance.now();

    const proc = Bun.spawn(
      ['curl', '-fSL', '-C', '-', '-o', destPath, src.url],
      {
        stdout: 'inherit',
        stderr: 'inherit',
      }
    );

    const exitCode = await proc.exited;
    if (exitCode !== 0) {
      throw new Error(`curl failed for ${src.filename} with exit code ${exitCode}`);
    }

    const finalSize = existsSync(destPath) ? statSync(destPath).size : 0;
    const elapsedSec = ((performance.now() - t0) / 1000).toFixed(1);
    console.log(`${prefix} Done ${src.filename}: ${formatMB(finalSize)} in ${elapsedSec}s`);
  }

  console.log('[download] All data sources ready.');
}

if (import.meta.main) {
  const args = parseArgs(process.argv.slice(2));
  downloadAll(args).catch((err) => {
    console.error('[download] Error:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
