# Eye-Comfort PDF Study Reader

A Windows-first, offline-first study environment for reading PDFs comfortably:
themes without pure white, page brightness/warmth/contrast/grayscale,
highlights, page notes, bookmarks, a 20-20-20 break reminder with a mandatory
break screen, a focus timer, and a Persian (RTL) / English (LTR) interface.

> Comfort features are reading-routine aids. Nothing here is a medical
> treatment, and no setting is claimed to prevent eye strain or damage.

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

> ⚠️ Status honesty: v0.1–v0.2 were developed on a Linux VM **without a Rust
> toolchain**, so the Rust core has **not been compiled yet** and Windows
> packaging is **untested**. The frontend build is verified (`npm run build`).
> The first Windows build is the verification step for `src-tauri/`.

## What works in v0.2 (frontend, browser-verifiable)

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

## Not implemented yet (roadmap)

- Rust compile + Windows installer verification (the Tauri/SQLite storage
  path is wired in the frontend but cannot be exercised until then).
- Whole-document print, custom theme editor, notes/highlights export,
  annotated-PDF export.
- OCR for scanned PDFs and optional, clearly-labeled AI study tools
  (summaries, flashcards) — later phases, offline reading stays the core.
- Persian-content sample PDF (needs font embedding/shaping; `test/sample.pdf`
  is English-only for now, regenerable via `scripts/make_sample_pdf.py`).

## Project layout

```
index.html                  app shell
src/main.ts                 reader logic (PDF.js, search, highlights, timers)
src/i18n.ts                 EN/FA strings + RTL switching
src/storage.ts              local persistence (settings + per-document state)
src/style.css               themes + layout
src-tauri/                  Rust core, Tauri config, capabilities, icon
scripts/make_sample_pdf.py  regenerates test/sample.pdf (no dependencies)
test/sample.pdf             3-page English sample for manual testing
```
