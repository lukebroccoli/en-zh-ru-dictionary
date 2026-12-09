# Russian–English–Chinese Local Dictionary

A 100% local, offline Russian–English–Chinese dictionary for macOS, built with Bun, React, and SQLite FTS5.

## Quick Start

```bash
./dict
```

Starts the local server at `http://127.0.0.1:4321` and opens it in your default browser. Running `./dict` while it is already running simply opens the browser tab.

To quit cleanly and immediately unload any Ollama models from RAM:
- Click **Quit** (power icon) in the top-right of the web UI, or
- Run `./dict stop` in Terminal, or
- Press `Ctrl+C` in the Terminal where `./dict` is running.

## What's Inside

- **1,308,847 entries** (`62,525` Russian, `961,282` English, `285,040` Chinese) compiled from Kaikki/Wiktionary and CC-CEDICT into `data/dictionary.sqlite` (~1.1 GB).
- **1,057,918 tri-lingual links** connecting Russian, English, and Chinese side-by-side with clickable cross-references.
- **Instant search**: auto-detects Cyrillic (handles stress marks and `ё`/`е`), Hanzi (Simplified and Traditional), English, and Pinyin (tone-marked, numbered like `xue2xi2`, or toneless like `nihao`).
- **Linguistic tools**: highlighted Russian stress marks and declension/conjugation tables, Chinese `简/繁` toggle, tone-colored Pinyin, Hanzi character breakdowns, etymologies, and example sentences.
- **Offline audio**: uses built-in macOS `say` voices (`Milena` for Russian, `Tingting` for Chinese, `Samantha` for English).
- **Google Translate–style Translate page**: switch to **Translate** in the top bar for instant offline translation between English, Russian, and Simplified Chinese powered by your local Ollama models (with Pinyin/Latin transliteration, offline speech, swap, history, and dictionary definitions below).
- **Study tools**: local bookmarks with notes, browsing history (stored separately in `data/user.sqlite`), and 1-click Anki `.tsv` export.

## Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `⌘K` or `/` | Focus search |
| `Enter` | Open top search result |
| `↑` / `↓` | Move through sidebar results |
| `⌘[` / `⌘]` | Back / Forward through viewed entries |
| `⌘P` | Pronounce current headword |
| `⌘D` | Bookmark current entry |
| `R` | Open a random word (when not typing) |
| `Esc` | Close Bookmarks / History drawer |

## Commands

```bash
./dict                # Start server and open browser
./dict stop           # Gracefully stop server and unload Ollama models from RAM
PORT=4500 ./dict      # Use a custom localhost port
./dict --build        # Re-download datasets, rebuild SQLite DB, and rebuild UI
bun test              # Run unit and API integration tests
bun run typecheck     # TypeScript check
bun run build:web     # Rebuild production frontend bundle
```

## Layout

- `dict` — one-command macOS launcher
- `data/dictionary.sqlite` — read-only compiled dictionary database
- `data/user.sqlite` — your bookmarks and history (preserved across DB rebuilds)
- `server/` — local Bun HTTP API, SQLite search/browse engine, and macOS TTS
- `web/` — React + Tailwind CSS MacBook browsing interface
- `scripts/` — dataset downloader and streaming SQLite builder
- `shared/` — TypeScript types, SQLite schema, and text/Pinyin normalizers
