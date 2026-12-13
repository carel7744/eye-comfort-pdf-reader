# Changelog

## 0.2.0 — 2026-12-13

### Added
- Multi-tab documents: open several PDFs (picker multi-select or drag &
  drop), tab bar with close/switch, per-tab page/zoom/fit-width and
  per-document highlights/notes/bookmarks/ink/markers; thumbnails cached
  per tab; reopening an open file switches to its tab.
- Table of contents sidebar from the PDF outline (nested, clickable,
  graceful empty state when a PDF has no outline).
- Print current page (🖨 / Ctrl+P): raster composite including highlights
  and ink, print CSS hides the app chrome. One page at a time; screen
  adjustments do not apply to print.
- Freehand annotation brush: canvas ink overlay with pen, highlighter and
  eraser, color/size/opacity controls, clear-page-ink; strokes persisted
  page-relative. Annotate mode toggle keeps text selection working when off.
- Important ❗ / question ❓ / review 🔁 page markers with a navigation
  list in the sidebar.
- Storage abstraction: inside Tauri, settings + document state persist to
  SQLite via Rust `kv_get`/`kv_set` (`invoke()`); in a browser they fall
  back to localStorage with identical data shapes.
- Sample PDF now carries an outline (nested) so the TOC can be tested.
- FA/EN strings for all new UI; RTL preserved.

### Verification
- `npm run build` passes; `vite preview` serves HTTP 200; sample PDF parses
  in PDF.js (3 pages, outline resolves to pages 1/1/2/3).
- Still untested: Rust compile and MSI/NSIS packaging (no cargo on the dev
  VM), the Tauri/SQLite storage path end-to-end, interactive brush/tab/print
  behaviour in a real browser or the Windows shell.

## 0.1.0 — 2026-12-13 (foundation)

First working foundation. Frontend verified by build; Rust core and Windows
packaging not yet compiled/tested (no Rust toolchain in the dev environment).

### Added
- Tauri v2 project structure targeting Windows MSI/NSIS, Rust core with
  SQLite-backed commands for annotations, notes, bookmarks, history, settings
  and local file reads (`src-tauri/`).
- PDF reader frontend (TypeScript + PDF.js): open via picker/drag & drop,
  page rendering with selectable text layer, thumbnails, navigation, zoom,
  fit-width, in-PDF search with clickable results.
- Five eye-comfort themes (Deep Dark, Warm Dark, Sepia, Warm Light, Natural;
  no pure white) and page brightness/warmth/contrast/grayscale adjustments
  applied to the rendered page.
- Text highlights in four colors, stored page-relative and persisted;
  per-page notes; bookmarks; reading-position restore.
- 20-20-20 break reminder with configurable interval/length and a mandatory
  countdown break overlay; focus timer with presets.
- Persian/English UI toggle with full RTL layout for Persian.
- `test/sample.pdf` (3 pages, English) + dependency-free generator script.
- README, ARCHITECTURE, .gitignore. No secrets, no personal documents.
