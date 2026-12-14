# Changelog

## 1.4.0 — 2026-12-14

### Added
- **Eye Comfort Engine.** Reading time is now measured honestly: a pure
  `ComfortEngine` counts active reading only while a document is open, the
  window is visible and focused, no break is running and there was real input
  in the last minute; input silence becomes idle time and a longer silence
  becomes an interruption. Sleep/hibernate gaps are never credited. Today's
  counters (reading time, completed and skipped breaks, interruptions, longest
  stretch) are persisted and shown in the stats panel. See
  `docs/EYE_COMFORT_ENGINE.md`.
- **Scheduler upgrades:** pause/resume of break reminders, a pre-break warning,
  and automatic deferral of a break that would land in the middle of an
  annotation. An optional soft two-note chime, never a flashing alert.
- **Reading profiles:** five built-ins (standard, deep focus, eye comfort, long
  study, night) plus profiles saved from the current settings. A profile is a
  sanitised patch of settings only — the document, page position, annotations
  and history are never touched. Settings also gained "restore defaults".

## 1.3.0 — 2026-12-14

### Added
- **Multi-tab documents.** Opening several files now keeps them all open in
  tabs instead of silently keeping only the last one. Each tab remembers its
  own page and zoom; re-opening an already-open file activates its tab.
  Ctrl+W closes the active tab, Ctrl+Tab / Ctrl+Shift+Tab cycles tabs.
- **Anki export button** in the Flashcards panel, saving the cards as an
  Anki-importable TSV file.

### Fixed
- **Long-break cadence.** With "long break every 3", the long break actually
  fired on the fourth break; it now fires on every third. Settings saved by
  older versions with the previous default (every 4) are migrated once to
  the new default; a deliberately chosen value is kept.

## 1.2.0 — 2026-12-14

### Fixed
- **Every stroke came out red.** The toolbar wrote the chosen colour, width
  and opacity into the app state, but the viewer kept its own hard-coded
  brush and was never told. The brush is now pushed into the viewer on every
  change (and initialised from the same state), so the pen and highlighter
  use the selected colour.

### Added
- **A scripted, evidence-based eye break.** Each break now follows a timed
  script (far focus → slow blinks → near–far focus, plus movement on long
  breaks) instead of rotating suggestions, with its own per-phase countdown.
  Added blink reminders between breaks, a 45-minute stretch guard that
  upgrades an overdue break to the long one, a live "next break in"
  countdown on the break button, and settings for both. A longer break now
  falls every third break by default (5 minutes each hour). See
  `docs/EYE_CARE.md` for the sources and their limits.

## 1.1.1 — 2026-12-14

### Fixed
- **Sharp text at Windows display scaling**: page canvases are now sized
  `round(css × deviceRatio)` and displayed at exactly that size, so one
  canvas pixel maps to one screen pixel at 100%, 125%, 150%, 200% and 300%
  scaling instead of being downsampled from a fixed 2× render that softened
  letter edges. The pixel cap for very large pages is preserved.
- **Undo/redo for annotations**: command history with Ctrl+Z,
  Ctrl+Shift+Z and Ctrl+Y (any keyboard layout, including Persian) plus
  toolbar buttons. Covers ink strokes, eraser passes (one pass over several
  strokes = one undo step), highlight creation/recolour/deletion, note
  creation/deletion, and clearing a page's annotations. Inside text fields
  Ctrl+Z is left to the browser.

## 1.1.0 — 2026-12-14

Stabilisation release: the 1.0 line hardened end to end, with publishing now
gated on every check passing.

### Fixed
- **Persian/Arabic search**: cross-span, RTL-robust matching — Arabic-letter
  queries (ك/ي variants, split words, visual order) now find Persian text.
  Text folding is shared between the frontend and the Rust core, covered by
  common test vectors.
- **Break/focus timers**: deadline-based clocks instead of tick counting, so
  sleep/throttling no longer drifts them; breaks can be made skippable.
- **Viewer rendering**: scheduler-based rendering with per-page sizes,
  cancellable renders and instant anchor restore on zoom.
- **Data durability**: ordered write queue with retry and user-visible
  failure, flush on hide/close, per-page highlights.
- **Storage core**: transactional toggles, soft library removal, safe
  settings load, schema migration v2 with backup/recovery, path validation.
- **Shell security**: CSP, least-privilege capabilities, save-path
  allow-list, PDF-only reads, CLI open-file, startup recovery notice and an
  exit checkpoint.

### Changed
- **rusqlite 0.32 → 0.44** (libsqlite3-sys 0.41), clearing RUSTSEC-2026-0459.
- Restored the `Res` type and `AppState::with` in the Tauri commands layer
  (61 Windows compile errors).

### Tests / CI
- Synthetic PDF fixtures and a real-browser e2e harness (repro + stress,
  including a 200-page Persian document); fixture generation now requires a
  Persian-capable font (Noto/DejaVu) instead of silently producing `???`.
- Publishing is gated on frontend, Rust core, e2e, dependency audit, the
  Windows MSI/NSIS build and a real Windows install/launch smoke test
  (debug port forwarded via window browser args, hardened diagnostics).

## 1.0.1 — 2026-12-13

Fixes from the first real run on Windows.

### Fixed
- **Opened PDF looked like nothing had opened**: pages rendered, but the
  welcome card stayed on top, the reading dock stayed hidden and the side
  panels said "no document". The document was only registered after the whole
  outline (table of contents) had been read, so a large textbook held it back,
  and any failing step left the app half-open. The welcome card now goes away
  as soon as pages exist, the document is registered immediately, the outline
  loads in the background, and a failing step shows its real error message.
- **Statistics panel looped forever**: rendering it requested fresh numbers,
  which re-rendered it, which requested them again. It now fetches once when it
  opens.
- **Side panels rebuilt on every page change**, resetting their scroll position
  and freezing on thousands of contents rows. Only the "current page" marker
  moves now, and the scroll position survives re-renders.
- **Soft text**: pages are rendered at 2–3× the display resolution (capped by
  a 20 MP per-page budget) with high-quality smoothing, and thumbnails at 2×
  their previous resolution.

## 1.0.0 — 2026-12-13

A full rebuild of the reader. The 0.x line stored whole documents as JSON
blobs, rendered one page at a time and had a stock emoji toolbar; this release
replaces the storage layer, the reader and the interface. Product renamed
**Eye-Comfort PDF Study Reader → Lumen**.

### Added — Rust storage core (`crates/reader-core`, 18 tests)
- New standalone crate (no Tauri, no async) owning SQLite: schema with
  `user_version` migrations, documents, highlights, ink strokes, notes,
  markers, bookmarks, flashcards, sessions and settings.
- Normalised rows instead of per-document JSON blobs: a highlight insert is
  one row, and concurrent edits no longer clobber each other.
- Document identity by SHA-256 of the normalised path (case-folded on
  Windows), study statistics with civil-date streaks and a padded day window,
  cross-document search over highlights/notes/flashcards, base64 file writing.
- `cargo test` runs on plain Linux in CI — the storage layer no longer needs a
  desktop toolchain to be verified.

### Added — reader
- Continuous-scroll virtualised rendering: every page has a slot immediately,
  canvases are created and released through an `IntersectionObserver`, DPR
  capped at 2.
- Zoom modes (fit width / fit page / custom) that re-fit when the window or
  the settings drawer changes the available width.
- In-document search with `<mark>` highlighting in the text layer and a result
  list; TOC; thumbnails rendered lazily.

### Added — eye comfort
- Page inversion (`invert` + `hue-rotate`, highlights switch to screen
  blending) for night reading; Deep Dark enables it automatically.
- Softer defaults: page brightness 88% and warmth 14% instead of a full-white
  page, and thumbnails now follow the same filters as the page.
- Settings drawer states plainly which controls change the page rendering and
  which only change the interface.

### Added — interface
- New "Lumen" design system: six token-based themes, SVG icon set, command
  palette (`Ctrl/⌘ K`), reading dock, settings drawer, selection tool,
  toast/busy states, empty states, keyboard map.
- Full Persian RTL through logical CSS properties; Persian typography and
  digits.

### Changed
- Break overlay is fully non-dismissible (no close control, Escape ignored),
  with breathing ring, rotating guidance and a long-break cycle.
- Focus timer, session accounting and statistics moved into small feature
  modules with their own state; export produces Markdown or an annotated copy
  and never writes the original PDF.
- README and ARCHITECTURE rewritten around the new architecture, with an
  explicit verified / unverified split.
- CI adds a `cargo test` job for the storage core.

### Removed
- `src/{storage,library,stats,study,export,ocr,ambient,toast,i18n}.ts` and the
  1440-line `src/main.ts` monolith, replaced by `src/core`, `src/ui`,
  `src/viewer`, `src/features`.

## 0.5.0 — 2026-12-13

### Added
- Annotated-PDF export now embeds per-page **notes, markers and
  bookmarks** too (previously highlights + ink only, the rest was
  Markdown-only). They are written as sticky-note text annotations —
  full Unicode, so Persian notes survive intact — with a small coloured
  margin badge (! / ? / R / B) drawn on the page. Several on one page
  stack without overlapping; empty notes and out-of-range pages are
  skipped.
- 4 new unit tests (34 total) that export, reload the PDF and assert the
  annotations and their exact text, including a Persian note.

### Fixed
- README/ARCHITECTURE roadmap no longer claims the Rust compile and
  Windows installer are unverified — CI proved both on 2026-12-13 and
  v0.4.1 shipped as a GitHub Release. Remaining verification is running
  the installer on a real Windows machine.

## 0.4.1 — 2026-12-13

Packaging/release only; no app behaviour change.

### Added
- GitHub Release automation: pushing a `v*` tag runs the frontend and
  Windows jobs, then publishes a release with the MSI + NSIS installers
  and a `SHA256SUMS.txt` attached — downloadable without sign-in, unlike
  Actions artifacts (which also expire).
- README: Download section pointing at the latest release, unsigned-
  installer SmartScreen note, and a corrected status note (CI first
  proved the Rust compile + MSI/NSIS packaging on 2026-12-13; the README
  still claimed both were untested).

## 0.4.0 — 2026-12-13

### Added
- Intelligent study, **local and extractive** (clearly labeled in UI; no
  generative AI, no uploads): page/selection summary by sentence ranking,
  key concepts (unigrams + bigrams with context, EN+FA stopwords, Persian
  normalisation), flashcards from selection or highlights (definition +
  cloze generation, deduped).
- Flashcard review mode: weakest-first queue, flip, know / not-yet
  grading, persisted per-card progress; export to Markdown and Anki TSV.
- OCR for scanned pages via tesseract.js (eng+fas), lazy-loaded chunk
  (~0.7 kB + 17 kB tesseract shim; worker/WASM/language data from CDN on
  first use, cached in IndexedDB after — UI and README say internet is
  needed once). OCR text panel with confidence, in-panel search, and OCR
  results included in the main PDF search for the session.
- Library: recent documents with reading progress (distinct visited
  pages, persisted in per-document state + `ecpr:library` registry),
  notes/highlights search across all known documents.
- Polish: toast system replacing `alert()`, busy/loading overlay, empty
  states, `:focus-visible` outlines, `prefers-reduced-motion` support,
  study streak + average session length in stats.
- Unit tests: vitest (30 tests) for study tools, stats aggregation,
  Markdown export, library progress/upsert, OCR scaling; `npm test` runs
  in the CI frontend job. Vite upgraded 5 → 8, vitest 5.
- FA/EN strings for all new UI; RTL preserved.

### Verification
- `npm test`: 30/30 pass. `npm run build` passes (OCR is a separate lazy
  chunk). `vite preview` serves HTTP 200. CI workflow YAML parses.
- Still untested: a real OCR run (needs network + a scanned page),
  interactive behaviour in a real browser/Windows shell, and the Rust
  compile / MSI / NSIS result (parent checks the CI run).

## 0.3.0 — 2026-12-13

### Added
- GitHub Actions CI (`.github/workflows/build-windows.yml`): fast Ubuntu
  frontend build/typecheck job, plus a `windows-latest` job (Node 20, Rust
  stable, cargo cache, manual `npx tauri build` steps) that compiles the
  Rust core and uploads MSI/NSIS installers as artifacts. Runs on push to
  `main` and via workflow_dispatch. This CI is how the Rust compile and
  Windows packaging get proven.
- Export: highlights/notes/markers/bookmarks to a Markdown download, and
  an annotated PDF copy (pdf-lib draws highlight rectangles + freehand ink
  onto a new file; notes/markers stay Markdown-only). Original untouched.
- Study stats: daily + total study time, pages read, recent session
  history (📊 panel in settings), persisted via the kv storage. Time
  counts only while a document is open, the window visible and no break
  overlay is up; each document page counts once per session.
- Custom theme: background/text/accent pickers + text-contrast slider,
  persisted; reading-width control for fit-width; distraction-free
  fullscreen (⛶ / `F` / `F11`, hides all chrome, `Esc` exits).
- Optional ambient sound, off by default: brown noise or rain-like noise
  generated locally with WebAudio (no files, offline), volume control.
- Keyboard shortcuts help overlay (`?`), plus new shortcuts: `+`/`−` zoom,
  `0` fit width, `B` bookmark, `A` annotate, `F`/`F11` fullscreen,
  `Esc` close help / exit annotate mode.
- FA/EN strings for all new UI; RTL preserved.

### Verification
- `npm run build` passes; `vite preview` serves HTTP 200; the CI workflow
  YAML parses; sample PDF still parses with its outline.
- Still untested: Rust compile and MSI/NSIS packaging **until the first CI
  run on GitHub**, the Tauri/SQLite path end-to-end, and interactive
  behaviour (fullscreen, ambient audio, export downloads, stats ticking)
  in a real browser or the Windows shell.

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
