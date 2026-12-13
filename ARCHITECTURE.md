# Architecture — Eye-Comfort PDF Study Reader

Decision (Carel, 2026-12-13): **Windows app, preferably Rust.** Chosen stack:
**Tauri v2 (Rust core) + TypeScript frontend + PDF.js + SQLite.**

Why not a pure-Rust UI (egui/iced + pdfium)? The hard parts of this product —
a selectable text layer, precise highlight geometry over rendered text,
Persian RTL layout and typography, rich theming — are exactly what a webview
does well and native Rust GUI toolkits do poorly today. Rust still owns the
parts it is best at: file access, SQLite storage, and Windows packaging.
Revisit only if Tauri blocks a concrete requirement, with evidence recorded.

## Layers

| Layer | Where | Owns |
|---|---|---|
| Rust core | `src-tauri/src/lib.rs` | File reads, SQLite (`reader.db` in the app-data dir): `kv`, `annotations`, `notes`, `bookmarks`, `history` tables; Tauri commands mirroring the frontend data shape |
| Frontend | `src/` (TypeScript, Vite) | UI, PDF.js rendering + text layer, search, highlight geometry, themes/filters, break + focus timers, FA/EN i18n |
| Shell config | `src-tauri/tauri.conf.json`, `capabilities/` | Window, MSI/NSIS bundle targets, minimal permissions (`core:default`, `dialog:allow-open`) |

## Key design rules

- **Original PDF is never modified.** Highlights are page-relative rects
  (0..1 coordinates) rendered as an overlay; notes/bookmarks/position live in
  app storage keyed by document identity (name + size + mtime in v0.1).
- **Comfort adjustments are rendering effects.** Brightness/warmth/contrast/
  grayscale are CSS filters on the rendered canvas; themes color the UI
  chrome. Docs and UI say so explicitly. No medical claims anywhere.
- **Offline-first.** Reading, annotation, themes, breaks and focus need no
  network. Study tools are local/extractive (no AI service). OCR is the
  one exception: tesseract.js fetches worker/WASM/eng+fas language data
  from a CDN on first use and caches them in IndexedDB; UI/docs label
  this explicitly. Bundling the language data was judged impractical
  (~15 MB) for now.
- **Study tools are extractive, not generative.** `src/study.ts` ranks
  verbatim sentences, counts terms (EN+FA stopwords, Persian/Arabic
  normalisation) and generates definition/cloze flashcards from the
  user's own text. Pure functions, unit-tested with vitest.
- **Library registry enables cross-document search.** kv storage has no
  key listing, so `ecpr:library` remembers known docIds; notes/highlights
  search loads each registered document's state. Reading progress is
  distinct visited pages (`visitedPages` in per-document state).
- **Storage abstraction (v0.2).** `src/storage.ts` detects the Tauri shell
  (`isTauri()` from `@tauri-apps/api/core`): inside Tauri, settings and
  per-document state JSON go to SQLite via the Rust `kv_get`/`kv_set`
  commands; in a plain browser the identical shapes fall back to
  `localStorage`. Row-level commands (annotation CRUD, notes, bookmarks,
  history) remain for a later migration. The Tauri path is wired and the Windows build is CI-verified
  (v0.4.1); exercising SQLite storage needs a real Windows run.
- **Tabs own document state.** Each open tab holds its PDF.js document,
  page, zoom/fit-width, TOC and cached thumbnails; highlights, notes,
  bookmarks, ink strokes and markers live in the persisted per-document
  state, so tabs never leak annotations into each other.
- **Ink is page-relative.** Freehand strokes store normalized points and a
  width as a fraction of page width; the ink canvas is an overlay above the
  text layer and only captures pointer events in annotate mode.
- **Export never touches the original.** Markdown export serializes the
  per-document state; the annotated copy loads the retained original bytes
  with pdf-lib, draws highlight rects and ink strokes (y-axis flipped from
  the stored top-left page-relative coordinates) and downloads a new file.
- **Stats are local and honest.** Study time ticks only while a document
  is open, the window is visible and no break overlay is up; pages count
  once per document page per app session. Stored under `ecpr:stats` via
  the same kv abstraction.
- **Ambient sound is generated, not shipped.** WebAudio brown/rain-like
  noise, off by default, no network or audio assets.
- **Print is a raster composite** of the current page (page canvas +
  highlights + ink) shown via print CSS. Whole-document, text-selectable
  printing is future work.

## Verification status (v0.5)

- ✅ Frontend: `npm run build` (TypeScript + Vite 8) passes; `vite preview`
  serves HTTP 200; sample PDF parses with a resolvable outline (TOC data
  path verified in Node). `npm test` (vitest, 34 tests) passes and runs
  in CI. OCR ships as a lazy chunk (0.7 kB + 17 kB shim).
- ⚠️ Interactive behaviour (tabs, brush, markers, print dialog) is
  implemented but not yet exercised in a real browser/Windows shell.
- ✅ Rust core + Windows packaging: **CI-verified 2026-12-13** — the GitHub
  Actions Windows job compiled the Tauri app and produced MSI + NSIS
  installers; v0.4.1 shipped them as a GitHub Release (all three jobs
  green). The dev VM still has no cargo/rustc, so local Rust builds are
  not possible; CI is the verification path. Running the installer on a
  real Windows machine remains untested.
- ⚠️ v0.3 additions (custom theme, reading width, fullscreen, Markdown +
  annotated-PDF export via pdf-lib, study stats, WebAudio ambient sound,
  shortcuts overlay) are build-verified only, not exercised interactively.
- ⚠️ Sample PDF is English-only; Persian content needs font embedding.

## Roadmap phases

1. Research/architecture/setup — this foundation (v0.1).
2. Reader/navigation: multi-tab, TOC, print-current-page done in v0.2; large-PDF perf and whole-document print remain.
3. Themes/comfort: custom theme, reading width, fullscreen done in v0.3.
4. Annotation: brush/markers in v0.2; Markdown + annotated-PDF export in v0.3.
5. Comfort Assistant: session stats in v0.3; smarter break scheduling remains.
6. Focus/productivity: daily stats + session history in v0.3; ambient sound added.
7. OCR + study tools: extractive summary/concepts/flashcards and
   tesseract.js OCR done in v0.4 (first OCR use needs internet once).
8. Testing/performance/security/release: unit tests + CI in v0.4, GitHub
   Release packaging in v0.4.1, notes/markers/bookmarks in annotated-PDF
   export in v0.5; interactive/real-Windows verification remains.
