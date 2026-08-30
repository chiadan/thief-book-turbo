# thief-book-turbo

[English](README.en.md) | [中文](README.md)

A VSCode extension for "slacking-off" reading: render TXT novels in the status bar with **multi-encoding support (no garbled text), instant page-turns, low memory**, plus bookmarks, full-text search, and chapter jump.

---

## How to use

1. **Install the extension**
   - Search `thief-book-turbo` in the VSCode Extensions view and install; or use the [Local install & packaging](#local-install--packaging) section below to install a `.vsix` file offline.
2. **Set the book path**
   Open Settings (macOS `Cmd+,` / Windows & Linux `Ctrl+,`), search for `thief-book-turbo.filePath`, and enter the **absolute path** to a local TXT file. Examples:
   - Windows: `C:\Users\you\books\demo.txt`
   - macOS / Linux: `/Users/you/books/demo.txt`
   - When switching books, change this setting and run `thief-book-turbo.reloadBook`, or rely on the "auto-reload on config change" feature.
3. **Open the Command Palette**
   Press `Cmd+Shift+P` (macOS) or `Ctrl+Shift+P` (Windows / Linux), type `thief-book-turbo`, and you'll see all commands:
   ![Command palette](doc/usage.png)
4. **Start turning pages (default shortcuts)**
   | macOS | Windows / Linux | Action |
   |---|---|---|
   | `Cmd + ,` | `Ctrl + Alt + ,` | Previous page |
   | `Cmd + .` | `Ctrl + Alt + .` | Next page |
   | `Cmd + ;` | `Ctrl + Alt + ;` | Jump to page (enter a page number) |
   | `Cmd + '` | `Ctrl + Alt + '` | Add bookmark |
   | `Cmd + M` | `Ctrl + M` | Boss key (switch to workspace/Git status) |

   On Windows you can also use the Command Palette to discover the shortcuts.

---

## What's new & improved vs. the original Thief-Book

This extension is rebuilt from the original `better-thief-book` (Thief Book). It keeps the "read novels in the status bar" core usage while fixing encoding support and performance gaps.

### 🆕 New features

| Feature | Description |
|---|---|
| Chapter jump | Auto-parses **Chinese & English chapters** (`第X章/回/卷/节`, `序章/楔子/番外`, `Chapter/Part/Volume + number/roman`), pick from a list to jump |
| Full-text search | Keyword search across the book (up to 50 hits with context); results **sorted by distance from the current page**, pick one to jump |
| Per-book progress | Each book remembers its own page in `globalState`; switching books never mixes progress, resumes on restart |
| Auto-reload on config change | Changes to `filePath` / `encoding` / `pageSize` trigger an automatic reload |
| i18n (中文/English) | Follows the VSCode UI language (commands, settings descriptions, status messages) |
| Force encoding setting | When auto-detection fails, force `gbk / big5 / utf-16le` etc. as a fallback |
| Upgraded boss key | One key switches to a fake "workspace/Git status" (`file · modified`, `branch · N changes`) instead of a fixed fake text |

### ⚡ Performance & robustness improvements

| Item | Original (Thief-Book) | This version (thief-book-turbo) |
|---|---|---|
| Encoding | UTF-8 only; GBK/Big5 always garbled | `jschardet` + `iconv-lite` auto-detection; 30+ encodings (GBK/Big5/Shift-JIS/EUC-KR…) decoded correctly |
| Memory | Multiple full-text `replace` copies | **Single copy** of the whole book; cleanup only on the current page; ~72 MB RSS after GC for a 12.5 M-char book |
| Page-turn UX | `setStatusBarMessage` flickers / steals messages | Persistent `StatusBarItem`; **0.002 ms** per page-turn |
| Startup | Sync read blocks the UI | Async read + **chunked decoding** (yields the event loop) + 64KB sampling; 38 MB book loads in ~300 ms |
| Page numbering | off-by-one: first 50 chars skipped | Correct page numbering from 1 |
| Robustness | — | Path trim (trailing-space guard), debounced progress writes (1 s), bookmark deletion by reference |

> Verified on 7 real novels (incl. 3 with 5 M+ characters): encoding auto-detected correctly, zero garbled text, sub-millisecond page-turns, 48~78 MB RSS after GC. See [test data](#test-book-set-data).

---

## Core features

### 1. Multi-encoding TXT, no garbled text
Automatic encoding detection (powered by `jschardet` + `iconv-lite`) supports:
- UTF-8 (with or without BOM)
- GBK / GB2312 / GB18030 (the most common Chinese encodings)
- Big5 (Traditional Chinese)
- Shift-JIS / EUC-JP (Japanese)
- EUC-KR (Korean)
- UTF-16LE / UTF-16BE (with BOM auto-detected)
- ISO-8859 / windows-125x and other single-byte encodings

Detection strategy (in `src/textEncoding.js`): BOM first → strict UTF-8 check (1MB sample) → jschardet on a 64KB sample (trusted only at ≥0.8 confidence) → fallback chain `utf-8 → gbk → big5` picks the best by decoding quality. Small samples (a few KB) are unreliable, so the fallback chain keeps them safe.

If auto detection still gets it wrong, you can force a specific encoding via setting (see the configuration table below).

### 2. Performance optimizations
- **Lower memory**: the whole book lives in a single decoded string — no extra "cleaned-up" copy is generated; newline/whitespace cleanup runs only on the current page
- **Smoother page-turns**: a persistent `StatusBarItem` instead of transient status messages — no flicker, no message contention with other extensions
- **Non-blocking startup**: `workspace.fs.readFile` is async; encoding detection samples only 64KB (a full-file scan would be ~13× slower)
- **Progress memory**: the current page is written back immediately, so the next launch resumes where you left off

### 3. New built-in features
- **Chapter jump**: auto-parses "第X章/回/卷/节" (Chinese) titles, lazy-evaluated and cached; pick from a QuickPick list to jump
- **Full-text search**: keyword search across the whole book (up to 50 hits, with surrounding context); pick one to jump straight to that page
- **Per-book progress**: each book remembers its own page in `globalState` — switching books never mixes up progress
- **Debounced writes**: rapid page-turns are coalesced into a single write within ~1 second
- **Auto-reload on config change**: changes to `filePath` / `encoding` / `pageSize` trigger an automatic reload — no need to manually run `reloadBook`
- **Chunked decoding**: large files are decoded in chunks and yield to the event loop, so the UI never freezes during load

### 4. Fixed bugs from the original Thief-Book
- Page numbering now starts at 1 correctly — the first 50 characters of every book are no longer skipped (off-by-one)
- `getJumpingPage(0)` correctly clamps to page 1 (the original mistakenly went to the input-box branch)
- Bookmark deletion matches by object reference, so two bookmarks with the same description are no longer confused

## Commands (Cmd/Ctrl+Shift+P → `thief-book-turbo`)

| Command ID | Description |
|---|---|
| `thief-book-turbo.getNextPage` | Next page |
| `thief-book-turbo.getPreviousPage` | Previous page |
| `thief-book-turbo.getJumpingPage` | Jump to page (enter a page number) |
| `thief-book-turbo.displayCode` | Boss key (toggle workspace/Git status / actual content) |
| `thief-book-turbo.reloadBook` | Reload (use when switching books) |
| `thief-book-turbo.addBookMark` | Add a bookmark |
| `thief-book-turbo.showBookMarkList` | Open bookmark list (jump / delete supported) |
| `thief-book-turbo.jumpToChapter` | Jump to chapter (parses "第X章/回/卷/节") |
| `thief-book-turbo.searchInBook` | Full-text search (find a word in the book and jump) |

## Shortcuts

| Shortcut (mac) | Shortcut (win) | Action |
|---|---|---|
| `cmd + ,` | `ctrl + alt + ,` | Previous page |
| `cmd + .` | `ctrl + alt + .` | Next page |
| `cmd + ;` | `ctrl + alt + ;` | Jump to page |
| `cmd + '` | `ctrl + alt + '` | Add bookmark |
| `cmd + m` | `ctrl + m` | Boss key |

## Settings (search `thief-book-turbo`)

| Setting | Default | Description |
|---|---|---|
| `thief-book-turbo.filePath` | (empty) | Absolute path of the TXT book |
| `thief-book-turbo.pageSize` | `50` | Characters per page (auto ×2 for English books) |
| `thief-book-turbo.isEnglish` | `false` | Whether the book is in English |
| `thief-book-turbo.encoding` | `auto` | `auto` for auto-detection, or manually pick `utf-8 / gbk / gb2312 / big5 / shift_jis / euc-jp / euc-kr / utf-16le / utf-16be` |
| `thief-book-turbo.lineBreak` | `" "` | Replacement symbol for newlines in the status bar |
| `thief-book-turbo.currPageNumber` | `1` | Fallback page number (the extension stores per-book progress in `globalState` first) |

## Local install & packaging

```bash
# Install a packaged vsix locally (or use Extensions view → ... → Install from VSIX)
code --install-extension build/thief-book-turbo-0.1.3.vsix

# Re-package (--no-yarn is required because the repo has yarn.lock but we use npm)
npx --yes @vscode/vsce package --no-yarn --out build/thief-book-turbo-0.1.3.vsix

# Tip: if the npm cache is locked (EPERM), point npm at a fresh cache directory:
# npm_config_cache="C:/Users/dan/AppData/Local/Temp/npm-cache-turbo" npx --yes @vscode/vsce package --no-yarn --out build/thief-book-turbo-0.1.3.vsix
```

The package is about 690 KB. `.vscodeignore` keeps test books (`data/`), test code (`test/`), and the local `*.txt` files out of the package — only runtime dependencies (`iconv-lite` / `jschardet`) and `src/` are bundled.

## Development

```bash
# Install dependencies (jschardet / iconv-lite); npm uses local proxy 127.0.0.1:7897 (see .npmrc)
npm install

# 31 unit tests for encoding and pagination logic (no VSCode required)
node test/runEncodingTest.js

# Simulate a real reading session over every txt in data/ (turn / jump / search / chapter / bookmark / boss key / reload)
node --expose-gc test/simulateUser.js
node --expose-gc test/simulateUser.js "D:/books/any-book.txt"

# Performance benchmark (defaults to the largest test book in data/)
node --expose-gc test/benchBook.js
node --expose-gc test/benchBook.js "D:/books/any-book.txt"

# Debug in VSCode: press F5 to launch the Extension Development Host (requires devDependencies installed)
```

## Test book set (`data/`)

> Book names and sources are obfuscated (numbered placeholders) and all `*.txt` files are ignored by `.gitignore`.

| ID | Size | Encoding | Notes |
|---|---|---|---|
| test-book-01 | 37.9 MB | UTF-8 | **13.44 M chars**, full novel, extreme scenario |
| test-book-02 | 14.4 MB | **GBK** | Full novel (7.61 M chars), real GBK large file |
| test-book-03 | 14.8 MB | UTF-8 | Full text (5.38 M chars) |
| test-book-04 | 1.7 MB | UTF-8 | Public-domain classic (600K chars) |
| test-book-05 | 1.2 MB | GBK | GBK byte-stream copy, validates non-UTF-8 path |
| test-book-06 | 2.5 MB | UTF-8 | Public-domain classic (900K chars) |
| test-book-07 | 0.7 MB | UTF-8/ASCII | English public-domain, English-reading scenario |

## Simulated user test results (2026-08-30, 7/7 all passed)

| Book | Encoding | Load | Turn | Jump | Chapters | Search / bookmark / boss key / reload |
|---|---|---|---|---|---|---|
| test-book-01 (13.44 M) | utf-8 | 306 ms | 0.004 ms | 0.011 ms | 1148 | all OK |
| test-book-02 (7.61 M) | **gbk auto** | 199 ms | 0.005 ms | 0.006 ms | 1283 | all OK (no garbled text) |
| test-book-03 (5.38 M) | utf-8 | 100 ms | 0.006 ms | 0.013 ms | 783 | all OK |
| test-book-05 (GBK copy) | **gbk auto** | 46 ms | 0.006 ms | 0.007 ms | 120 | all OK (no garbled text) |
| test-book-06 | utf-8 | 35 ms | 0.003 ms | 0.014 ms | 120 | all OK |
| test-book-04 | utf-8 | 34 ms | 0.003 ms | 0.007 ms | 120 | all OK |
| test-book-07 (English) | utf-8 | 16 ms | 0.024 ms | 0.010 ms | 0 (no "第X章" pattern) | all OK |

## Performance benchmark

### Extreme case (test-book-01) — 37.94 MB, UTF-8, 13.44 M chars, 268,863 pages

| Metric | Result |
|---|---|
| Encoding | utf-8 auto-detected correctly, no garbled text on any sampled page (U+FFFD = 0) |
| Load time | 307 ms (chunked decoding; UI never freezes) |
| Page-turn | next 0.004 ms, prev 0.002 ms (60 fps target is 16 ms) |
| Random jump | 0.003 ms |
| Resident memory | 77.8 MB RSS after GC (text 26.9 MB, V8 heap 32.5 MB) |

### Simulated 12.5 M-char GBK file — 22.1 MB, 290 ms load, 72 MB resident

Both typical real-world scenarios (GBK simplified Chinese and UTF-8 full novel) are validated: correct auto-detection, zero garbled text, sub-millisecond page-turns, ~72 MB resident.

## FAQ

**Q: The status bar shows nothing after opening the extension.**
A: Double-check that `thief-book-turbo.filePath` points to a valid TXT absolute path, then run `thief-book-turbo.reloadBook`.

**Q: The text looks garbled.**
A: First hover the status bar item to see the detected encoding in the tooltip. If it's wrong, set `thief-book-turbo.encoding` to the actual encoding (e.g. `gbk`) and run `reloadBook`.

**Q: Why only 50 characters at a time?**
A: The status bar has limited space; this is intentional. Hold / repeatedly press the shortcut to chain page-turns, or increase `pageSize`.

**Q: Page number looks wrong after switching books.**
A: Run `thief-book-turbo.reloadBook` to reset the page number and reload the new book. Auto-reload on config change also handles this.
