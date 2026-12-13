# Architecture — Lumen

Decision (2026-12-13): **Windows-first desktop app, Rust where it matters,
webview where it wins.**

Tauri v2 shell + a standalone Rust storage crate + a TypeScript/PDF.js reader.

Why not a pure-Rust UI (egui / iced / pdfium)? The hard parts of this product —
a selectable text layer, highlight geometry that tracks rendered text, Persian
RTL layout and typography, rich theming — are what a webview does well today.
Rust still owns what it is best at: durable storage, file access, packaging.
Revisit only with evidence that Tauri blocks a concrete requirement.

## Layers

| Layer | Where | Owns |
|---|---|---|
| Storage core | `crates/reader-core` | SQLite schema + migrations, documents, highlights, ink, notes, markers, bookmarks, flashcards, sessions, settings, global search, base64 file writing. No Tauri, no async, no UI — a plain library with integration tests. |
| Desktop shell | `src-tauri` | Window, native dialogs, drag & drop events, IPC command surface, one `Mutex<Store>` in app state |
| Reader | `src/viewer/viewer.ts` | PDF.js document, continuous-scroll virtualisation, canvas rendering, text layer, search, selection → normalised rects, ink capture |
| UI | `src/ui`, `src/styles` | Rail, sidebar panels, dock, settings drawer, command palette, selection tool, break overlay, design tokens |
| Features | `src/features` | Breaks, focus timer, session accounting, extractive study tools, export, OCR, ambient audio |
| Glue | `src/core` | Bridge (Tauri IPC or `localStorage` fallback), store + channels, i18n (EN/FA), icons, actions registry |

The split exists so the risky logic is testable without a desktop toolchain:
`cargo test --manifest-path crates/reader-core/Cargo.toml` runs on plain Linux,
and the frontend runs in a browser through the fallback bridge.

## Storage model

SQLite in the app-data dir (`reader.db`), `PRAGMA user_version` migrations.

```
documents(id, path, title, pages, last_page, progress, seconds, favorite,
          added_at, opened_at)
highlights(id, doc_id, page, rects_json, color, text, created_at)
strokes(id, doc_id, page, color, width, opacity, points_json, created_at)
notes(id, doc_id, page, body, quote, rects_json, created_at, updated_at)
markers(doc_id, page, kind, UNIQUE(doc_id, page, kind))
bookmarks(doc_id, page, UNIQUE(doc_id, page))
flashcards(id, doc_id, page, front, back, source, grade, reviews, due_at)
sessions(id, started_at, ended_at, seconds, pages, doc_id)
settings(key, json)
```

Rules that keep it honest:

- **Document identity is a path hash** (`sha2` of the normalised path, lowercased
  on Windows). Reopening the same file finds its annotations; no content hashing
  of large files on the hot path.
- **Annotations are page-relative** (0..1 rects, normalised points). They survive
  zoom changes, window resizes and DPI differences without recomputation.
- **One row per fact.** The previous design serialised a whole document's state
  into a JSON blob per save; that made concurrent edits lossy and every write
  O(document). Now a highlight insert touches one row.
- **Settings are a versioned JSON blob** under one key, read once at boot and
  written on change — a deliberately small escape hatch, `#[serde(default)]`
  everywhere so old rows keep loading.

## Reader

- One `.page` slot per PDF page is created up front with a fixed aspect ratio
  and a placeholder, so scroll position and total height are correct before any
  page is painted.
- An `IntersectionObserver` (900px margin) renders pages that are near the
  viewport and releases canvases that are far away. Canvases are drawn at
  `devicePixelRatio` capped at 2.
- Zoom modes: `width`, `page`, `custom`. Fit modes recompute on resize and when
  the settings drawer opens (the drawer reserves inline-end space so
  fit-to-width still fits the *visible* area).
- Text layer from PDF.js is the selection source; selections are converted to
  page-relative rects, which is what highlights, notes and markers store.
- Search caches extracted page text per document; hits are wrapped in
  `<mark class="find">` inside the text layer and listed in the sidebar.

## Visual comfort

- **Page filters** (brightness, warmth, contrast, grayscale, invert) are CSS
  filters on the rendered canvas and on thumbnails, driven by custom properties
  on the document root. They change how the page is *drawn*; the file is
  untouched, and exports/print do not inherit them.
- Inversion is `invert()` + `hue-rotate(180deg)` so colours keep their hue.
  Highlight overlays switch from `multiply` to `screen` blending on inverted
  pages so they stay visible.
- **Interface colours** come from six token sets in `src/styles/tokens.css`;
  the custom theme derives surfaces with `color-mix` from three user colours.
- Persian support is logical CSS (`padding-inline`, `inset-inline`) plus
  `html[dir="rtl"]`, so one stylesheet serves both directions.

## Behaviour decisions

- **Breaks are non-dismissible by design.** No close control, Escape is
  ignored, the countdown cannot be skipped. The user can configure interval and
  length; they cannot accidentally ignore it.
- **The original PDF is never written.** Export produces a *new* file: Markdown
  notes, or an annotated copy with highlights, ink and sticky-note annotations
  drawn by pdf-lib.
- **Study tools are extractive, not generative.** Summaries and key concepts are
  verbatim sentences ranked by term frequency (EN + FA stopwords, Persian/Arabic
  normalisation). Flashcards come from the user's own text. Nothing is uploaded.
- **OCR is optional and lazy.** tesseract.js is fetched on first use and cached
  in IndexedDB; UI labels it as local and marks OCR text as machine-read.
- **Browser fallback exists for development.** `src/core/bridge.ts` implements
  the same interface over `localStorage`, which is why UI work and headless
  smoke tests need no desktop build.
