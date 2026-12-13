# Lumen — eye-comfort PDF study reader

A Windows-first desktop study environment for long PDF reading sessions.
Rust storage core, Tauri v2 shell, TypeScript + PDF.js reader, Persian (RTL)
and English (LTR).

> Comfort features are reading-routine aids. Nothing here is a medical
> treatment, and no setting is claimed to prevent eye strain or eye damage.

## What it is

Lumen is not a PDF viewer with a dark mode bolted on. The page itself is the
subject of the design: it is rendered with adjustable light (brightness,
warmth, contrast, grayscale, optional inversion), the chrome stays quiet, and
the reader keeps a record of what you actually studied — highlights, ink,
notes, markers, bookmarks, flashcards, sessions.

Everything below the UI is a real Rust crate with tests, not a JSON blob in
`localStorage`. The PDF file on disk is never modified.

## Download (Windows)

Installers are built by CI on every push to `main`. The release job publishes
a GitHub Release for the version in `src-tauri/tauri.conf.json` as soon as that
version has no release yet — bump the version to cut a release:

- Latest release: <https://github.com/carel7744/eye-comfort-pdf-reader/releases/latest>
- Build artifacts: the `lumen-windows` artifact of the latest green
  [Build run](https://github.com/carel7744/eye-comfort-pdf-reader/actions)

Pick the **MSI** or the **NSIS `.exe`**. The installers are unsigned, so
Windows SmartScreen may warn on first run (*More info* → *Run anyway*).
`SHA256SUMS.txt` is published with each release.

> The product was renamed from *Eye-Comfort PDF Study Reader* to *Lumen* in
> 1.0.0. If you installed a 0.x build, uninstall it first — Windows treats the
> two product names as separate applications.

## Features

**Reading**
- Continuous vertical scroll with virtualised page rendering (only visible
  pages plus a margin hold a canvas), so large documents stay responsive.
- Open via picker, drag & drop, recent library, or command palette.
- Thumbnails, PDF outline (TOC), page navigation, zoom, fit width / fit page,
  reading width, fullscreen focus mode, print.
- Full-text search inside the document with highlighted hits and a result list.
- Reading position, zoom and panel state restored per document.

**Eye comfort**
- Six themes: Deep Dark, Warm Dark, Sepia, Warm Light, Natural, Custom.
  No pure-white surfaces anywhere in the UI.
- Page-only adjustments: brightness, warmth (sepia + saturation), contrast,
  grayscale, and **page inversion** for night reading. Deep Dark turns
  inversion on automatically.
- These filters change how the page is *drawn on screen*. They never touch the
  PDF file, and they do not apply to exports or printing.
- Interface-only adjustments (background, text colour, accent, reading width,
  motion) are labelled separately in Settings → Comfort.

**Reading Comfort Assistant**
- Work/break timer with configurable interval, break length, and a longer
  break every *N* cycles.
- Breaks are **mandatory**: the overlay has no close button, Escape does not
  dismiss it, and the countdown has to finish. It shows a breathing ring, a
  rotating set of relaxation steps (look far away, blink, relax the eyes,
  change posture, move), and the time left.
- The 20-20-20 pattern is the default (20 minutes / 20 seconds).

**Study tools**
- Highlights in five colours (customisable) stored page-relative, so they
  survive zoom and window changes.
- Freehand ink: pen, highlighter, eraser; size, opacity, colour.
- Notes per page and per selection, searchable across the whole library.
- Markers: important / question / review, plus bookmarks.
- Flashcards with review mode, grading, Markdown and Anki TSV export.
- Extractive study helpers (summary, key concepts) computed locally — no
  network calls, clearly labelled as generated text, never mixed into the PDF.
- OCR for scanned pages via tesseract.js (English + Persian), lazy-loaded.

**Focus and statistics**
- Focus timer with an on-screen ring; finishing it can roll into a long break.
- Study time, pages read, streak, per-day chart, recent sessions.
- Optional locally generated ambient sound (brown noise, rain-like).

**Interface**
- Command palette (`Ctrl/⌘ K`), keyboard map (`?`), toasts, empty states,
  visible focus rings, `prefers-reduced-motion` support.
- Persian UI switches the whole layout to RTL (logical CSS properties
  throughout) with Persian typography and digits.

## Stack

| Layer | Choice | Why |
| --- | --- | --- |
| Desktop shell | Tauri v2 | Small binaries, native WebView2 on Windows, no Node runtime shipped |
| Storage | Rust + SQLite (`crates/reader-core`) | One tested, transactional home for every annotation and setting |
| Reader | TypeScript + PDF.js | Mature text layer, selection, search, broad PDF support |
| Build | Vite | Fast dev server, small production bundle |
| OCR | tesseract.js (lazy) | Optional, offline after the first download |

Details and the reasoning behind them: [`ARCHITECTURE.md`](ARCHITECTURE.md).

## Development

```bash
npm install
npm run dev        # http://localhost:1420 — browser fallback uses localStorage
npm test           # vitest (study tools, export, metadata)
npm run build      # tsc --noEmit && vite build -> dist/

cargo test --manifest-path crates/reader-core/Cargo.toml   # storage core
```

The frontend runs in a plain browser for UI work; the browser build swaps the
Tauri bridge for a `localStorage` implementation with the same interface.

### Build the Windows app

Prerequisites: [Rust](https://rustup.rs) stable (MSVC toolchain), Node.js 20+,
Microsoft C++ Build Tools, WebView2 (preinstalled on Windows 11).

```powershell
npm install
npm run tauri dev     # desktop app in development
npm run tauri build   # MSI + NSIS in src-tauri/target/release/bundle/
```

## Verification status

Honest split between what is checked and what is not:

- **Verified in this repo's CI/local runs**: TypeScript type check, production
  bundle, 29 vitest tests, 18 Rust tests (storage, marks, study stats, search,
  base64 file writing), and a headless-Chromium pass over the real UI
  (open, render, select, highlight, theme switch, settings drawer, palette).
- **Verified by CI only**: the Rust desktop shell compiles and the MSI/NSIS
  installers are produced on `windows-latest`. The development machine has no
  WebKitGTK, so `tauri build` cannot run locally.
- **Not verified**: interactive use of the installed app on a real Windows
  machine (window chrome, native file dialogs, printing, installer/signing).
  Treat 1.0.0 as a first release candidate until you have run it on Windows.

Known gaps: installers are unsigned; whole-document printing is not
implemented (current page only); reflowable text mode for PDFs is not
implemented (zoom and reading width only); OCR needs one online run to fetch
its language data; the sample PDF is English-only.

## Project layout

```
crates/reader-core/         Rust storage core: SQLite schema, documents, marks,
                            study stats, global search, base64 file writing
  src/{model,db,docs,marks,study,search,codec}.rs
  tests/core.rs             18 integration tests
src-tauri/                  Tauri shell: window, dialog commands, IPC surface
  src/{lib,commands}.rs
src/
  main.ts                   controller: open/close, actions, keyboard, drag & drop
  core/                     bridge (Tauri + browser fallback), store, i18n, icons
  viewer/viewer.ts          continuous-scroll PDF.js reader, text layer, ink
  ui/                       shell, panels, drawer, palette, selection tool, toasts
  features/                 breaks, focus, sessions, study, export, ocr, ambient
  styles/                   design tokens (6 themes), shell, reader, overlays
tests/                      vitest suites
.github/workflows/          frontend + Rust core on Ubuntu, Tauri build on Windows
test/sample.pdf             3-page English sample for manual testing
```

## Roadmap

Done: architecture and project setup, reader, themes and comfort controls,
annotations and notes, break assistant, focus mode and statistics.
Next: real-Windows verification pass, signed builds, whole-document print,
optional reflow mode, bundled OCR language data.
