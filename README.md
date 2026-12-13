# Eye-Comfort PDF Study Reader

A Windows-first, offline-first study environment for reading PDFs comfortably:
themes without pure white, page brightness/warmth/contrast/grayscale,
highlights, page notes, bookmarks, a 20-20-20 break reminder with a mandatory
break screen, a focus timer, and a Persian (RTL) / English (LTR) interface.

> Comfort features are reading-routine aids. Nothing here is a medical
> treatment, and no setting is claimed to prevent eye strain or damage.

## Download (Windows)

Grab the latest **MSI** or **NSIS (.exe)** installer from
[GitHub Releases](https://github.com/carel7744/eye-comfort-pdf-reader/releases/latest)
— no sign-in needed. `SHA256SUMS.txt` on the same page lets you verify the
download. The installers are unsigned, so Windows SmartScreen may warn on
first run ("More info" → "Run anyway").

## Stack

- **Tauri v2** shell with a **Rust core** (`src-tauri/`) — file access and
  SQLite persistence (annotations, notes, bookmarks, history, settings).
- **TypeScript + Vite** frontend (`src/`), **PDF.js** (`pdfjs-dist`) rendering
  with a selectable text layer.
- Windows packaging targets: **MSI** and **NSIS** (see `src-tauri/tauri.conf.json`).

## Run the frontend (any OS, for development/testing)

```bash
npm install
npm run dev        # http://localhost:1420
```

Open `test/sample.pdf` (drag & drop or *Open PDF*) to try the reader.
Production build check:

```bash
npm test           # vitest unit tests (study tools, stats, export, library)
npm run build      # tsc --noEmit && vite build  -> dist/
npm run preview    # serve the built app
```

## Build the Windows app

Prerequisites on Windows: [Rust](https://rustup.rs) (stable, MSVC toolchain),
Node.js 20+, Microsoft C++ Build Tools, WebView2 (preinstalled on Windows 11).

```powershell
npm install
npm run tauri dev     # run the desktop app in development
npm run tauri build   # produce MSI + NSIS installers in src-tauri/target/release/bundle/
```

> ⚠️ Status honesty: developed on a Linux VM **without a Rust toolchain**,
> so nothing is compiled locally. GitHub Actions
> (`.github/workflows/build-windows.yml`) is the verification step: every
> push to `main` runs the frontend tests/build on Ubuntu and the full
> Tauri build (Rust compile + MSI/NSIS packaging) on `windows-latest` —
> first fully green on 2026-12-13. Pushing a `v*` tag additionally
> publishes a GitHub Release with the installers and SHA-256 checksums
> attached. Still untested: running the installed app on a real Windows
> machine.

## What works in v0.4 (frontend, browser-verifiable)

- Open local PDFs via file picker or drag & drop (multiple at once);
  original files never modified. **Multi-tab**: tab bar with close/switch;
  each tab keeps its own page, zoom, highlights, notes, bookmarks, ink and
  markers. Reopening an already-open file switches to its tab.
- **Table of contents** from the PDF outline (nested, clickable) in the
  Contents sidebar tab; PDFs without an outline show an empty state.
- Page rendering with selectable text layer, thumbnails sidebar, page
  navigation (buttons, page input, arrow keys), zoom, fit-width.
- In-PDF full-text search with result list (click to jump).
- Themes: Deep Dark, Warm Dark, Sepia, Warm Light, Natural (no pure white).
- Page adjustments applied to the rendered page: brightness, warmth,
  contrast, grayscale. (These affect rendering only, not the PDF file.)
- Highlights: select text → pick a color; stored page-relative, listed in the
  Notes tab, deletable, persisted across reopen.
- Per-page notes, bookmarks (☆), reading-position restore.
- Break reminder (20-20-20 style): configurable interval (set `0.05` minutes
  to test quickly) and break length; mandatory overlay with countdown that
  cannot be dismissed early.
- Focus timer (15/25/45/60 min presets, start/pause/reset).
- FA/EN UI toggle; Persian switches the whole UI to RTL.
- **Freehand annotation**: Annotate toggle → pen / highlighter / eraser with
  color, size and opacity; strokes are stored page-relative and persist.
  Turning annotate mode off restores text selection.
- **Markers**: ❗ important / ❓ question / 🔁 review per page, with a
  clickable navigation list in the Markers sidebar tab.
- **Print** (🖨 or Ctrl+P): prints the **current page only**, as a raster
  composite including highlights and ink. Limits: one page at a time, no
  selectable text in the printout, page adjustments (brightness/warmth) are
  screen-only and do not apply to print.
- Settings + per-document state persist locally. Inside Tauri they go to
  SQLite via the Rust `kv_get`/`kv_set` commands; in a plain browser the
  same JSON shapes live in localStorage (see ARCHITECTURE.md).
- **Custom theme**: background / text / accent color pickers plus a text
  contrast slider (choose *Custom* in the theme menu; picking a color
  switches to it), persisted. **Reading width** control narrows the
  fit-width page. **Distraction-free fullscreen** (⛶, `F` or `F11`) hides
  all chrome; `Esc` exits.
- **Export**: notes/highlights/markers/bookmarks to a Markdown file, and an
  **annotated PDF copy** (highlights + ink drawn onto a new file via
  pdf-lib, and since v0.5 notes/markers/bookmarks embedded as sticky-note
  annotations with margin badges — Persian note text preserved). The
  original PDF is never modified.
- **Study stats** (📊): today/total study time and pages read, plus a
  recent-session history, persisted locally. Time counts while a document
  is open and visible and no break overlay is up; a page counts once per
  session.
- **Ambient sound** (optional, off by default): brown noise or rain-like
  noise generated locally with WebAudio — no audio files, works offline.
- **Keyboard shortcuts** help overlay (`?` button or key): Ctrl/⌘+O open,
  Ctrl/⌘+P print, arrows/PgUp/PgDn navigate, `+`/`−` zoom, `0` fit width,
  `B` bookmark, `A` annotate, `F`/`F11` fullscreen, `Esc` close/exit.
- **CI**: GitHub Actions builds the frontend on Ubuntu and the full Tauri
  Windows app (MSI + NSIS artifacts) on `windows-latest` for every push to
  `main` (manual steps, cargo cached).
- **Study tools (local, extractive — not generative AI)**: summarize the
  current page or a selection (sentences lifted verbatim from the document,
  ranked by term frequency), key concepts with context sentences, and
  flashcards generated from a selection or from all highlights
  (definition and cloze cards). EN + FA stopwords and Persian/Arabic
  normalisation included. Nothing is uploaded.
- **Flashcards**: review mode (weakest cards first) with flip and
  know / not-yet grading, persisted progress per card, export to Markdown
  and Anki TSV.
- **OCR for scanned pages** (tesseract.js, English + Persian): runs on the
  current page, shows the recognised text with confidence, and OCR text is
  searchable in the session (including from the main search box). The OCR
  code is lazy-loaded. **First use needs internet** to download the worker,
  WASM core and language data from a CDN; tesseract.js caches them in
  IndexedDB afterwards. Bundling ~15 MB of language data into the
  installer was judged impractical for now.
- **Library**: recent documents with reading progress (% of distinct pages
  visited), persisted; notes + highlights search across **all** known
  documents. Reopening a recent document still needs picking the file
  (progress/notes are kept); clicking an open one switches to its tab.
- **Polish**: toast notifications (no more blocking alerts), busy/loading
  overlay, empty states, visible keyboard focus, `prefers-reduced-motion`
  respected, study streak + average session in stats.
- **Unit tests**: vitest suite (34 tests) over summary/key-concept/
  flashcard generation, stats aggregation, Markdown export, library
  progress and OCR scaling; runs in CI before the frontend build.

## Not implemented yet (roadmap)

- Running the installer on a real Windows machine (Rust compile + MSI/NSIS
  packaging are CI-verified since v0.4.1; the Tauri/SQLite storage path
  still needs a real Windows run to exercise).
- Whole-document print.
- Bundled offline OCR language data (first OCR use currently needs
  internet once); generative-AI study features are not planned — the
  extractive local tools above are the honest scope.
- Persian-content sample PDF (needs font embedding/shaping; `test/sample.pdf`
  is English-only for now, regenerable via `scripts/make_sample_pdf.py`).

## Project layout

```
index.html                  app shell
src/main.ts                 reader logic (PDF.js, search, highlights, timers)
src/stats.ts                study time / pages / session history
src/ambient.ts              WebAudio ambient noise (offline, generated)
src/export.ts               Markdown + annotated-PDF export
src/study.ts                extractive summary, key concepts, flashcards, notes search
src/ocr.ts                  lazy tesseract.js OCR (eng+fas, CDN first use)
src/library.ts              recent documents + reading progress
src/toast.ts                toast notifications + busy overlay
tests/                      vitest unit tests (npm test)
.github/workflows/          CI: Ubuntu frontend + Windows Tauri build
src/i18n.ts                 EN/FA strings + RTL switching
src/storage.ts              local persistence (settings + per-document state)
src/style.css               themes + layout
src-tauri/                  Rust core, Tauri config, capabilities, icon
scripts/make_sample_pdf.py  regenerates test/sample.pdf (no dependencies)
test/sample.pdf             3-page English sample for manual testing
```
