/**
 * Lumen — application controller.
 *
 * Boots the store, mounts the shell and owns the document lifecycle: open a
 * file, load its annotations, keep progress, and route every UI action to the
 * viewer, the store or the Rust core.
 */

import "./styles/tokens.css";
import "./styles/app.css";
import "./styles/reader.css";
import "./styles/overlays.css";

import { api, inTauri } from "./core/bridge";
import { actions, setActions } from "./core/actions";
import { setLang, t } from "./core/i18n";
import type { Lang } from "./core/i18n";
import {
  addHighlight, addNote, addStroke, addTab, clearPageInk, emit, flushSettings, flushWrites, initStore, on, refreshCards, removeTab, tabById,
  setPersistErrorHandler,
  refreshDocs, removeHighlight, removeNote, removeStroke, removeStrokes, restoreHighlight, restoreNote,
  restoreStrokes, setDoc, setHighlightColor, setPage, setUi, setTool,
  state, toggleBookmark, toggleMarker, updateNote, updateSettings,
} from "./core/store";
import type { OpenDoc } from "./core/store";
import type { DocMarks, DocumentRecord, Highlight, Rect, Stroke } from "./core/types";
import { DEFAULT_SETTINGS } from "./core/types";
import { history } from "./core/undo";
import { applyProfile, profileById, profileFromSettings } from "./core/profiles";
import { $, debounce, uid } from "./core/utils";
import { Viewer } from "./viewer/viewer";
import type { SelectionInfo } from "./viewer/viewer";
import { mountDock, mountShell, setFindCount, syncDock } from "./ui/shell";
import { addCards, invalidateThumbs, mountPanels, renderPanel, showStudy } from "./ui/panels";
import { mountSelectionTool } from "./ui/seltool";
import { closeDrawer, mountDrawer, openDrawer } from "./ui/drawer";
import { mountPalette, openPalette } from "./ui/palette";
import { mountShortcuts, showShortcuts } from "./ui/shortcuts";
import { setBusy, toast } from "./ui/toast";
import { applyTheme, THEME_ORDER } from "./ui/theme";
import { breakSnapshot, isBreaking, mountBreaks, startBreak } from "./features/breaks";
import { comfortAdherence, comfortSnapshot, mountComfort } from "./features/comfort";
import { mountFocus, toggle as toggleFocusTimer } from "./features/focus";
import { flush, mountSessions, saveProgress } from "./features/session";
import { keyConcepts, summarize } from "./features/study";
import { exportAnnotatedPdfFile, exportMarkdownFile } from "./features/export";
import { ocrCanvas, ocrScaleFor } from "./features/ocr";
import { AmbientPlayer } from "./features/ambient";

/** Strokes erased during the current eraser drag (one undo step per drag). */
let erasedInGesture: Stroke[] = [];

/**
 * True while a tab/document switch is loading. viewer.load() jumps to the
 * incoming tab's page before state.doc points at it, so onPage would write
 * that page onto the outgoing tab; ignore page events until the switch lands.
 */
let docSwitching = 0;

const viewer = new Viewer($("viewport"), $("pages"), {
  onPage: (page) => {
    if (docSwitching > 0) return;
    setPage(page);
    persistProgress();
  },
  onScaleChange: (scale, mode) => {
    state.viewerScale = scale;
    state.ui.zoomMode = mode as "width" | "page" | "custom";
    emit("ui");
  },
  onSelection: (selection: SelectionInfo | null) => {
    state.selection = selection;
    emit("ui");
  },
  onCreateStroke: (stroke) => {
    addStroke(stroke);
    viewer.refreshMarks();
    history.push({
      label: t("undoStroke"),
      undo: () => { removeStrokes([stroke.id]); viewer.refreshMarks(); },
      redo: () => { restoreStrokes([stroke]); viewer.refreshMarks(); },
    });
  },
  onEraseStroke: (id) => {
    const stroke = state.doc?.marks.strokes.find((s) => s.id === id);
    if (stroke) erasedInGesture.push(stroke);
    removeStroke(id);
    viewer.refreshMarks();
  },
  onInkGestureEnd: () => {
    // One drag of the eraser over several strokes is one undo step.
    if (!erasedInGesture.length) return;
    const gone = erasedInGesture;
    erasedInGesture = [];
    history.push({
      label: t("undoErase"),
      undo: () => { restoreStrokes(gone); viewer.refreshMarks(); },
      redo: () => { removeStrokes(gone.map((s) => s.id)); viewer.refreshMarks(); },
    });
  },
});

/** Undo or redo the latest annotation edit and tell the user what happened. */
function stepHistory(kind: "undo" | "redo"): void {
  if (!state.doc) return;
  try {
    const command = kind === "undo" ? history.undo() : history.redo();
    if (!command) {
      toast(t(kind === "undo" ? "nothingToUndo" : "nothingToRedo"), "info", 1400);
      return;
    }
    viewer.refreshMarks();
    renderPanel();
    toast(`${t(kind === "undo" ? "undone" : "redone")}: ${command.label}`, "info", 1600);
  } catch (error) {
    console.error(`${kind} failed`, error);
    toast(String(error), "error", 5000);
  }
}
const persistProgress = debounce(() => {
  if (state.doc) saveProgress(state.doc.page);
}, 600);

/**
 * Push the current pen/highlighter brush into the viewer.
 *
 * The viewer keeps its own brush object (it is the layer that actually draws),
 * so without this the toolbar's colour, width and opacity never reached it and
 * every stroke came out in the viewer's built-in red.
 */
let brushKey = "";
function syncBrush(): void {
  const key = `${state.brushColor}|${state.brushWidth}|${state.brushOpacity}`;
  if (key === brushKey) return;
  brushKey = key;
  viewer.setBrush({ color: state.brushColor, width: state.brushWidth, opacity: state.brushOpacity });
}

const ambient = new AmbientPlayer();

/* ---------------- document lifecycle ---------------- */

async function openBytes(bytes: ArrayBuffer, path: string, title: string, sizeBytes: number): Promise<void> {
  const now = Date.now();
  const first = await api.registerDocument({ path, title, numPages: 0, sizeBytes, now });
  // Already open in a tab: bring that tab forward instead of reloading it.
  const existing = tabById(first.id);
  if (existing) {
    await activateDoc(existing);
    return;
  }
  snapshotActiveTab();
  docSwitching += 1;
  const { numPages } = await viewer.load(bytes, first.id, first.lastPage).catch((error) => {
    docSwitching -= 1;
    throw error;
  });
  viewer.setDocId(first.id);
  // Pages are on screen from here on: the welcome card must go away even if a
  // later step stumbles.
  $("empty-state").hidden = true;

  let record = first;
  try {
    record = await api.registerDocument({ path, title, numPages, sizeBytes, now });
  } catch (error) {
    console.error("register failed", error);
    record = { ...first, numPages };
  }
  let marks: DocMarks;
  try {
    marks = await api.loadMarks(record.id);
  } catch (error) {
    console.error("marks failed", error);
    marks = { highlights: [], strokes: [], notes: [], markers: [], bookmarks: [] };
    toast(`${t("openError")}: ${String(error)}`, "error", 6000);
  }
  const doc: OpenDoc = {
    record,
    pdf: viewer.pdfDocument!,
    bytes,
    marks,
    page: Math.min(Math.max(1, record.lastPage), numPages),
    numPages,
    toc: [],
    ocr: new Map(),
    zoomMode: state.ui.zoomMode,
    zoomScale: state.viewerScale,
  };
  addTab(doc);
  setDoc(doc);
  docSwitching -= 1;
  viewer.applySettings(state.settings);
  viewer.setTool(state.ui.tool);
  invalidateThumbs();
  void refreshDocs();
  void refreshCards();
  if (numPages > 400) toast(t("bigFile"), "info", 4200);
  // Outline last and in the background: big textbooks can have thousands of entries.
  void viewer.loadToc().then((toc) => {
    if (state.doc === doc) {
      doc.toc = toc;
      emit("toc");
    }
  });
}

async function openPath(path: string): Promise<void> {
  setBusy(true);
  try {
    const info = await api.inspectDocument(path);
    const bytes = await api.readDocument(path);
    await openBytes(bytes, info.path, info.title, info.sizeBytes);
  } catch (error) {
    console.error(error);
    toast(`${t("openError")}: ${error instanceof Error ? error.message : String(error)}`, "error", 7000);
  } finally {
    setBusy(false);
  }
}

async function openRecord(record: DocumentRecord): Promise<void> {
  const open = tabById(record.id);
  if (open) {
    await activateDoc(open);
    return;
  }
  if (!inTauri()) {
    toast(t("reopenHint"), "error", 4000);
    return;
  }
  const path = await api.documentPath(record.id);
  if (!path) {
    toast(t("fileMissing"), "error");
    return;
  }
  await openPath(path);
}

/** Remember the active tab's page and zoom so switching back restores them. */
function snapshotActiveTab(): void {
  const doc = state.doc;
  if (!doc) return;
  // viewer.page is the navigation intent; doc.page can lag a smooth scroll.
  if (viewer.isOpen) doc.page = Math.min(Math.max(1, viewer.page), doc.numPages);
  doc.zoomMode = state.ui.zoomMode;
  doc.zoomScale = state.viewerScale;
}

/** Bring an already-open tab to the front, restoring page and zoom. */
async function activateDoc(doc: OpenDoc): Promise<void> {
  if (state.doc?.record.id === doc.record.id) return;
  snapshotActiveTab();
  flush();
  let numPages: number;
  docSwitching += 1;
  try {
    ({ numPages } = await viewer.load(doc.bytes, doc.record.id, doc.page));
  } catch (error) {
    docSwitching -= 1;
    // A faster tab switch superseded this load; the newer one wins.
    if (String(error).includes("superseded")) return;
    throw error;
  }
  doc.numPages = numPages;
  doc.pdf = viewer.pdfDocument!;
  viewer.setDocId(doc.record.id);
  $("empty-state").hidden = true;
  setDoc(doc);
  viewer.applySettings(state.settings);
  viewer.setTool(state.ui.tool);
  viewer.setZoomMode(doc.zoomMode, doc.zoomScale);
  state.viewerScale = viewer.scaleValue;
  state.ui.zoomMode = doc.zoomMode;
  // Zoom restore re-layouts and can move the scroll; land on the tab's page.
  viewer.goToPage(doc.page, false);
  docSwitching -= 1;
  invalidateThumbs();
  if (!doc.toc.length) {
    void viewer.loadToc().then((toc) => {
      if (state.doc === doc) {
        doc.toc = toc;
        emit("toc");
      }
    });
  }
}

async function closeTab(id: string): Promise<void> {
  const wasActive = state.doc?.record.id === id;
  if (wasActive) {
    flush();
    saveProgress(state.doc!.page);
  }
  const next = removeTab(id);
  if (!wasActive) {
    emit("doc"); // refresh the tab strip
    return;
  }
  if (next) {
    // state.doc still points at the closed tab; clear it so activateDoc runs.
    state.doc = null;
    await activateDoc(next);
    return;
  }
  setDoc(null);
  void viewer.destroy();
  invalidateThumbs();
  $("empty-state").hidden = false;
  document.title = t("appName");
}

function closeDoc(): void {
  if (state.doc) void closeTab(state.doc.record.id);
}

function filePicker(): HTMLInputElement {
  let input = document.getElementById("file-input") as HTMLInputElement | null;
  if (!input) {
    input = document.createElement("input");
    input.type = "file";
    input.id = "file-input";
    input.accept = "application/pdf,.pdf";
    input.multiple = true;
    input.hidden = true;
    input.addEventListener("change", () => {
      const files = Array.from(input!.files ?? []);
      input!.value = "";
      void openFiles(files);
    });
    document.body.append(input);
  }
  return input;
}

async function openFiles(files: File[]): Promise<void> {
  const pdfs = files.filter((file) => file.type === "application/pdf" || /\.pdf$/i.test(file.name));
  if (!pdfs.length) return;
  setBusy(true);
  try {
    for (const file of pdfs) {
      const bytes = await file.arrayBuffer();
      await openBytes(bytes, `file://${file.name}`, file.name, file.size);
    }
  } finally {
    setBusy(false);
  }
}

/* ---------------- selection actions ---------------- */

function selectionText(): string {
  return state.selection?.text ?? window.getSelection()?.toString().trim() ?? "";
}

function clearSelection(): void {
  window.getSelection()?.removeAllRanges();
  state.selection = null;
  emit("ui");
}

/* ---------------- printing ---------------- */

async function printCurrentPage(): Promise<void> {
  const doc = state.doc;
  if (!doc) return;
  const canvas = await viewer.composePage(doc.page, 2);
  if (!canvas) return;
  const area = document.createElement("div");
  area.className = "print-area";
  const image = document.createElement("img");
  image.src = canvas.toDataURL("image/png");
  image.alt = `${doc.record.title} — ${doc.page}`;
  area.append(image);
  document.body.append(area);
  document.body.dataset.printing = "true";
  window.setTimeout(() => {
    window.print();
    document.body.dataset.printing = "false";
    area.remove();
  }, 60);
}

/* ---------------- OCR ---------------- */

async function runOcr(): Promise<void> {
  const doc = state.doc;
  if (!doc) return toast(t("needDoc"), "error");
  setBusy(true);
  try {
    const base = await viewer.renderPageCanvas(doc.page, ocrScaleFor(612));
    if (!base) return;
    const result = await ocrCanvas(base, "eng+fas");
    doc.ocr.set(doc.page, result.text);
    showStudy(
      t("ocrText"),
      `<p class="hint">${t("page")} ${doc.page} · ${t("ocrConfidence")} ${result.confidence}%</p>` +
        `<pre class="ocr-text">${escapeHtml(result.text || t("noResults"))}</pre>`,
    );
    toast(t("ocrDone"), "success");
  } catch (error) {
    console.error(error);
    toast(t("ocrFailed"), "error");
  } finally {
    setBusy(false);
  }
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (char) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[char] ?? char));
}

/* ---------------- actions ---------------- */

function registerActions(): void {
  setActions({
    openPdf: () => {
      if (inTauri()) {
        void api.pickPdf().then((path) => {
          if (path) void openPath(path);
        });
      } else {
        filePicker().click();
      }
    },
    openPath,
    openRecord,
    closeDoc,
    activateTab: async (id) => { const tab = tabById(id); if (tab) await activateDoc(tab); },
    closeTab,
    goToPage: (page) => {
      if (!state.doc) return;
      viewer.goToPage(page);
      setPage(page);
    },
    goToRect: (page, rect: Rect) => {
      viewer.goToRect(page, rect);
      setPage(page);
    },
    zoomBy: (factor) => {
      viewer.zoomBy(factor);
      state.viewerScale = viewer.scaleValue;
      syncDock();
    },
    setZoom: (mode) => {
      viewer.setZoomMode(mode);
      state.viewerScale = viewer.scaleValue;
      syncDock();
    },
    toggleBookmark: () => {
      if (!state.doc) return toast(t("needDoc"), "error");
      void toggleBookmark(state.doc.page, "").then((added) => {
        toast(t(added ? "bookmarkAdded" : "bookmarkRemoved"), "info", 1600);
        renderPanel();
      });
    },
    toggleMarker: (kind) => {
      if (!state.doc) return toast(t("needDoc"), "error");
      void toggleMarker(kind).then(() => renderPanel());
    },
    setPanel: (panel) => {
      setUi({ panel, panelOpen: true });
      renderPanel();
    },
    togglePanel: () => {
      setUi({ panelOpen: !state.ui.panelOpen });
      renderPanel();
    },
    openSettings: (tab) => openDrawer(tab),
    closeSettings: () => closeDrawer(),
    setTheme: (id) => chooseTheme(id),
    cycleTheme: () => {
      const index = THEME_ORDER.indexOf(state.settings.theme);
      const next = THEME_ORDER[(index + 1) % THEME_ORDER.length];
      chooseTheme(next);
      toast(`${t("theme")}: ${next}`, "info", 1400);
    },
    toggleFocusSession: () => toggleFocusTimer(),
    toggleFocusMode: () => {
      const on2 = document.body.dataset.focus !== "true";
      document.body.dataset.focus = String(on2);
      setUi({ focus: on2 });
      window.setTimeout(() => viewer.setZoomMode("width"), 80);
    },
    startBreak: (long) => startBreak(long),
    setTool: (tool) => {
      setTool(tool);
      viewer.setTool(tool);
      syncDock();
    },
    find: (query) => {
      if (!state.doc) return;
      void viewer.search(query).then((results) => {
        if (!results) return; // superseded by a newer search
        state.findQuery = query;
        state.findResults = results;
        viewer.setQuery(query);
        emit("find");
        if (query.trim().length >= 2) {
          setUi({ panel: "search", panelOpen: true });
          renderPanel();
        }
        const total = results.reduce((sum, hit) => sum + hit.count, 0);
        setFindCount(results.length, total);
      });
    },
    searchAll: (query) => {
      void api.searchAll(query, 80).then((hits) => {
        state.allHits = hits;
        state.allQuery = query;
        emit("find");
      });
    },
    highlightSelection: (color) => {
      const selection = state.selection;
      if (!selection) return toast(t("noSelection"), "error");
      const created: Highlight[] = [];
      const recolored: { id: string; from: string; to: string }[] = [];
      for (const part of selection.parts) {
        const before = new Map((state.doc?.marks.highlights ?? []).map((h) => [h.id, h.color]));
        const result = addHighlight({ page: part.page, color, text: part.text.slice(0, 800), rects: part.rects });
        if (!result) continue;
        const previous = before.get(result.id);
        if (previous === undefined) created.push(result);
        else if (previous !== result.color) recolored.push({ id: result.id, from: previous, to: result.color });
      }
      if (created.length || recolored.length) {
        history.push({
          label: t("undoHighlight"),
          undo: () => {
            for (const h of created) removeHighlight(h.id);
            for (const r of recolored) setHighlightColor(r.id, r.from);
          },
          redo: () => {
            for (const h of created) restoreHighlight(h);
            for (const r of recolored) setHighlightColor(r.id, r.to);
          },
        });
      }
      clearSelection();
      viewer.refreshMarks();
      renderPanel();
    },
    noteFromSelection: () => {
      const selection = state.selection;
      if (!selection) return toast(t("noSelection"), "error");
      state.pendingQuote = selection.text.slice(0, 600);
      setUi({ panel: "notes", panelOpen: true });
      renderPanel();
      clearSelection();
      window.setTimeout(() => {
        document.querySelector<HTMLTextAreaElement>("#panel-body textarea")?.focus();
      }, 60);
    },
    copySelection: () => {
      const text = selectionText();
      if (!text) return toast(t("noSelection"), "error");
      void navigator.clipboard?.writeText(text).then(
        () => toast(t("copied"), "success", 1400),
        () => toast(t("copied"), "error", 1400),
      );
    },
    summarizeSelection: () => {
      const text = selectionText();
      if (!text) return toast(t("noSelection"), "error");
      const { sentences, sourceSentences } = summarize(text, 5);
      showStudy(t("summaryOf"), sentences.map((line) => `<p>${escapeHtml(line)}</p>`).join("")
        + `<p class="hint">${sentences.length} / ${sourceSentences}</p>`);
    },
    cardsFromSelection: () => {
      const doc = state.doc;
      const text = selectionText();
      if (!doc) return toast(t("needDoc"), "error");
      if (!text) return toast(t("noSelection"), "error");
      void addCards([{ text, source: doc.record.title, page: doc.page, docId: doc.record.id }])
        .then((count) => toast(`${count} ${t("cardsMade")}`, count ? "success" : "info"));
    },
    summarizePage: () => {
      const doc = state.doc;
      if (!doc) return toast(t("needDoc"), "error");
      void pageText(doc.page).then((text) => {
        const { sentences, sourceSentences } = summarize(text, 6);
        showStudy(t("summaryOf"), sentences.map((line) => `<p>${escapeHtml(line)}</p>`).join("")
          + `<p class="hint">${sentences.length} / ${sourceSentences}</p>`);
      });
    },
    keyConcepts: () => {
      const doc = state.doc;
      if (!doc) return toast(t("needDoc"), "error");
      void pageText(doc.page).then((text) => {
        const concepts = keyConcepts(text, 12);
        showStudy(t("concepts"), concepts.map((concept) =>
          `<div class="card"><div class="card__front">${escapeHtml(concept.term)} <span class="chip">×${concept.count}</span></div>`
          + (concept.context ? `<div class="card__back">${escapeHtml(concept.context)}</div>` : "")
          + `</div>`).join(""));
      });
    },
    cardsFromHighlights: () => {
      const doc = state.doc;
      if (!doc) return toast(t("needDoc"), "error");
      const inputs = doc.marks.highlights
        .filter((highlight) => highlight.text.trim().length > 10)
        .map((highlight) => ({
          text: highlight.text,
          source: doc.record.title,
          page: highlight.page,
          docId: doc.record.id,
        }));
      if (!inputs.length) return toast(t("noHighlights"), "error");
      void addCards(inputs).then((count) => toast(`${count} ${t("cardsMade")}`, count ? "success" : "info"));
    },
    refreshMarks: () => {
      viewer.refreshMarks();
      renderPanel();
    },
    exportMarkdown: () => {
      const doc = state.doc;
      if (!doc) return toast(t("needDoc"), "error");
      void exportMarkdownFile(doc.record.title, doc.marks).then((path) => {
        if (path) toast(`${t("exported")} · ${path}`, "success", 3600);
      });
    },
    exportPdf: () => {
      const doc = state.doc;
      if (!doc) return toast(t("needDoc"), "error");
      setBusy(true);
      void exportAnnotatedPdfFile(doc.record.title, doc.bytes, doc.marks)
        .then((path) => {
          if (path) toast(`${t("exported")} · ${path}`, "success", 3600);
        })
        .catch((error) => {
          console.error(error);
          toast(t("openError"), "error");
        })
        .finally(() => setBusy(false));
    },
    ocrPage: () => void runOcr(),
    toggleLang: () => {
      const next: Lang = state.settings.lang === "fa" ? "en" : "fa";
      updateSettings({ lang: next });
      applyLanguage();
    },
    showShortcuts,
    showPalette: openPalette,
    setFavorite: (docId, favorite) => {
      void api.setFavorite(docId, favorite).then(() => refreshDocs());
    },
    removeDoc: (docId) => {
      void (async () => {
        if (tabById(docId)) await closeTab(docId);
        await api.removeDocument(docId);
        await refreshDocs();
      })();
    },
    openHit: (docId, page) => {
      const open = tabById(docId);
      if (open) {
        void activateDoc(open).then(() => actions.goToPage(page));
        return;
      }
      const record = state.docs.find((item) => item.id === docId);
      if (record) {
        void openRecord(record).then(() => {
          if (state.doc?.record.id === docId) actions.goToPage(page);
        });
      }
    },
    newNote: (page) => {
      const doc = state.doc;
      if (!doc) return toast(t("needDoc"), "error");
      const quote = state.pendingQuote;
      state.pendingQuote = null;
      const created = addNote({ page, body: "", quote });
      if (created) {
        let snapshot = created;
        history.push({
          label: t("undoNote"),
          undo: () => {
            // keep whatever the user typed meanwhile, so redo restores it
            snapshot = state.doc?.marks.notes.find((n) => n.id === created.id) ?? snapshot;
            removeNote(created.id);
          },
          redo: () => restoreNote(snapshot),
        });
      }
      setUi({ panel: "notes", panelOpen: true });
      renderPanel();
      window.setTimeout(() => {
        document.querySelector<HTMLTextAreaElement>("#panel-body textarea")?.focus();
      }, 60);
    },
    editNote: (id) => {
      const doc = state.doc;
      const note = doc?.marks.notes.find((item) => item.id === id);
      if (!note) return;
      setUi({ panel: "notes", panelOpen: true });
      renderPanel();
      window.setTimeout(() => {
        const textarea = document.querySelector<HTMLTextAreaElement>("#panel-body textarea");
        if (!textarea) return;
        textarea.value = note.body;
        textarea.focus();
        textarea.addEventListener("blur", () => updateNote(id, textarea.value.trim()), { once: true });
      }, 60);
    },
    deleteNote: (id) => {
      const note = state.doc?.marks.notes.find((n) => n.id === id);
      removeNote(id);
      if (note) {
        history.push({
          label: t("undoDeleteNote"),
          undo: () => restoreNote(note),
          redo: () => removeNote(note.id),
        });
      }
      renderPanel();
    },
    deleteHighlight: (id) => {
      const highlight = state.doc?.marks.highlights.find((h) => h.id === id);
      removeHighlight(id);
      if (highlight) {
        history.push({
          label: t("undoDeleteHighlight"),
          undo: () => restoreHighlight(highlight),
          redo: () => removeHighlight(highlight.id),
        });
      }
      viewer.refreshMarks();
      renderPanel();
    },
    clearInk: () => {
      const doc = state.doc;
      if (!doc) return;
      const page = doc.page;
      const removed = doc.marks.strokes.filter((s) => s.page === page);
      clearPageInk(doc.page);
      if (removed.length) {
        history.push({
          label: t("undoClear"),
          undo: () => { restoreStrokes(removed); viewer.refreshMarks(); },
          redo: () => { removeStrokes(removed.map((s) => s.id)); viewer.refreshMarks(); },
        });
      }
      viewer.refreshMarks();
    },
    undo: () => stepHistory("undo"),
    redo: () => stepHistory("redo"),
    setProfile: (id) => {
      const profile = profileById(id, state.settings.customProfiles);
      if (!profile) return;
      // Only settings change: the open document, its page and its annotations
      // are untouched, so switching a profile never moves the reader.
      updateSettings({ ...applyProfile(state.settings, profile), profile: id });
      const label = profile.nameKey ? t(profile.nameKey) : (profile.name ?? id);
      toast(`${t("profiles")}: ${label}`, "info", 2200);
    },
    saveProfile: (name) => {
      const label = name.trim();
      if (!label) return;
      const profile = profileFromSettings(`custom-${uid()}`, label, state.settings);
      updateSettings({ customProfiles: [...state.settings.customProfiles, profile], profile: profile.id });
      toast(`${t("profiles")}: ${label}`, "success", 2200);
    },
    restoreDefaults: () => {
      // The reader's language, saved profiles, highlight colours and today's
      // comfort log are not "comfort defaults" and are kept.
      updateSettings({
        ...DEFAULT_SETTINGS,
        lang: state.settings.lang,
        customProfiles: state.settings.customProfiles,
        comfortLog: state.settings.comfortLog,
        highlightColors: state.settings.highlightColors,
      });
      toast(t("restoreDefaults"), "info", 2000);
    },
  });
}

async function pageText(page: number): Promise<string> {
  const doc = state.doc;
  if (!doc) return "";
  const text = await viewer.pageText(page);
  if (text.trim()) return text;
  return doc.ocr.get(page) ?? "";
}

/* ---------------- language / theme ---------------- */

function applyLanguage(): void {
  setLang(state.settings.lang as Lang);
  mountShell();
  mountPanels();
  mountShortcuts();
  renderPanel();
  syncDock();
}

/* ---------------- keyboard ---------------- */

function mountKeyboard(): void {
  document.addEventListener("keydown", (event) => {
    const target = event.target as HTMLElement | null;
    const typing = !!target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA"
      || target.tagName === "SELECT" || target.isContentEditable);
    const mod = event.ctrlKey || event.metaKey;

    if (mod && event.code === "KeyW" && state.doc) {
      event.preventDefault();
      actions.closeDoc();
      return;
    }
    if (mod && event.key === "Tab" && state.tabs.length > 1) {
      event.preventDefault();
      const index = state.tabs.findIndex((tab) => tab.record.id === state.doc?.record.id);
      const step = event.shiftKey ? -1 : 1;
      const next = state.tabs[(index + step + state.tabs.length) % state.tabs.length];
      void actions.activateTab(next.record.id);
      return;
    }
    if (mod && event.key.toLowerCase() === "o") {
      event.preventDefault();
      actions.openPdf();
      return;
    }
    if (mod && event.key.toLowerCase() === "k") {
      event.preventDefault();
      openPalette();
      return;
    }
    if (mod && event.key.toLowerCase() === "f") {
      event.preventDefault();
      setUi({ findOpen: true });
      const field = document.getElementById("find-field");
      if (field) field.hidden = false;
      document.querySelector<HTMLInputElement>("#find-field input")?.focus();
      return;
    }
    if (mod && event.key.toLowerCase() === "p") {
      event.preventDefault();
      void printCurrentPage();
      return;
    }
    // Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y undo annotation edits. Inside a text
    // field the browser's own undo is left alone. `code` keeps it working on
    // non-Latin keyboard layouts such as Persian.
    if (mod && !typing && !event.altKey) {
      const isZ = event.code === "KeyZ" || event.key.toLowerCase() === "z";
      const isY = event.code === "KeyY" || event.key.toLowerCase() === "y";
      if (isZ || isY) {
        event.preventDefault();
        actions[isY || event.shiftKey ? "redo" : "undo"]();
        return;
      }
    }
    if (typing || isBreaking()) return;

    switch (event.key) {
      case "ArrowRight":
      case "PageDown":
        event.preventDefault();
        actions.goToPage((state.doc?.page ?? 1) + (state.settings.lang === "fa" && event.key === "ArrowRight" ? -1 : 1));
        break;
      case "ArrowLeft":
      case "PageUp":
        event.preventDefault();
        actions.goToPage((state.doc?.page ?? 1) + (state.settings.lang === "fa" && event.key === "ArrowLeft" ? 1 : -1));
        break;
      case "+":
      case "=":
        event.preventDefault();
        actions.zoomBy(1.15);
        break;
      case "-":
        event.preventDefault();
        actions.zoomBy(1 / 1.15);
        break;
      case "0":
        event.preventDefault();
        actions.setZoom("width");
        break;
      case "?":
        event.preventDefault();
        showShortcuts();
        break;
      case "Escape":
        if (state.ui.drawer) actions.closeSettings();
        else if (state.ui.tool !== "none") actions.setTool("none");
        else if (state.ui.findOpen) {
          setUi({ findOpen: false });
          const field = document.getElementById("find-field");
          if (field) field.hidden = true;
          actions.find("");
        }
        break;
      default: {
        const key = event.key.toLowerCase();
        if (key === "b") actions.toggleBookmark();
        else if (key === "a") actions.setTool(state.ui.tool === "pen" ? "none" : "pen");
        else if (key === "p") actions.setTool(state.ui.tool === "pen" ? "none" : "pen");
        else if (key === "h") actions.setTool(state.ui.tool === "highlighter" ? "none" : "highlighter");
        else if (key === "e") actions.setTool(state.ui.tool === "eraser" ? "none" : "eraser");
        else if (key === "f") actions.toggleFocusMode();
        else if (key === "m") actions.toggleMarker("important");
        else if (key === "n") actions.newNote(state.doc?.page ?? 1);
      }
    }
  });
}

/* ---------------- drag and drop ---------------- */

function mountDropZone(): void {
  const veil = $("drop-veil");
  let depth = 0;
  window.addEventListener("dragenter", (event) => {
    event.preventDefault();
    depth += 1;
    veil.hidden = false;
  });
  window.addEventListener("dragover", (event) => event.preventDefault());
  window.addEventListener("dragleave", () => {
    depth = Math.max(0, depth - 1);
    if (!depth) veil.hidden = true;
  });
  window.addEventListener("drop", (event) => {
    event.preventDefault();
    depth = 0;
    veil.hidden = true;
    const files = Array.from(event.dataTransfer?.files ?? []);
    if (files.length) void openFiles(files);
  });

  if (!inTauri()) return;
  void import("@tauri-apps/api/webview").then(({ getCurrentWebview }) => {
    void getCurrentWebview().onDragDropEvent((event) => {
      const payload = event.payload;
      if (payload.type === "enter" || payload.type === "over") veil.hidden = false;
      else if (payload.type === "leave") veil.hidden = true;
      else if (payload.type === "drop") {
        veil.hidden = true;
        const paths = payload.paths.filter((path) => /\.pdf$/i.test(path));
        if (!paths.length) return;
        void (async () => {
          for (const path of paths) await openPath(path);
        })();
      }
    });
  });
}

/* ---------------- theme ---------------- */

/**
 * Deep Dark is meant to be dark paper with light text, so it flips the page
 * inversion on. Leaving it flips the page back. A hand-set inversion
 * (anything other than 0 or 100) is left alone.
 */
function chooseTheme(id: string): void {
  const invert = state.settings.pageInvert ?? 0;
  const auto = invert === 0 || invert === 100;
  const patch: { theme: string; pageInvert?: number } = { theme: id };
  if (auto) {
    if (id === "deep-dark") patch.pageInvert = 100;
    else if (invert === 100) patch.pageInvert = 0;
  }
  updateSettings(patch);
  applyTheme(state.settings);
}

/* ---------------- overlays ---------------- */

const DRAWER_W = 340;

/** The settings drawer overlays the stage, so the reader re-fits beside it. */
function syncDrawerInset(): void {
  const open = state.ui.drawer;
  document.body.dataset.drawer = String(open);
  viewer.setInset(open ? DRAWER_W : 0);
}

/* ---------------- boot ---------------- */

async function boot(): Promise<void> {
  await initStore();
  setLang(state.settings.lang as Lang);
  applyTheme(state.settings);
  viewer.applySettings(state.settings);
  state.viewerScale = viewer.scaleValue;

  registerActions();
  mountShell();
  mountDock();
  mountPanels();
  mountSelectionTool();
  mountDrawer();
  mountPalette();
  mountShortcuts();
  mountBreaks();
  mountComfort();
  mountFocus();
  mountSessions();
  mountKeyboard();
  on("ui", syncDrawerInset);
  on("ui", syncBrush);
  syncDrawerInset();
  syncBrush();
  mountDropZone();

  setPersistErrorHandler(() => toast(t("saveFailed"), "error", 7000));
  const flushAll = (): void => {
    flushSettings();
    void flushWrites();
  };
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushAll();
  });
  window.addEventListener("pagehide", flushAll);
  window.addEventListener("beforeunload", flushAll);

  $("empty-open").addEventListener("click", () => actions.openPdf());
  $("empty-library").addEventListener("click", () => actions.setPanel("library"));
  $("empty-mark").innerHTML = `<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>`;
  $("empty-title").textContent = t("emptyTitle");
  $("empty-hint").textContent = t("emptyHint");
  $("empty-open").textContent = t("open");
  $("empty-library").textContent = t("navLibrary");
  $("drop-box").textContent = t("dropHere");
  renderRecentStrip();

  on("settings", () => {
    applyTheme(state.settings);
    viewer.applySettings(state.settings);
  });
  on("docs", renderRecentStrip);
  on("doc", () => {
    renderRecentStrip();
    $("empty-state").hidden = !!state.doc;
  });

  let ambientKey = `${state.settings.ambient}:${state.settings.ambientVolume}`;
  if (state.settings.ambient !== "off") {
    const resume = (): void => {
      void ambient.play(state.settings.ambient as "off", state.settings.ambientVolume);
    };
    window.addEventListener("pointerdown", resume, { once: true });
    window.addEventListener("keydown", resume, { once: true });
  }
  on("settings", () => {
    const next = `${state.settings.ambient}:${state.settings.ambientVolume}`;
    if (next === ambientKey) return;
    ambientKey = next;
    void ambient.play(state.settings.ambient as "off", state.settings.ambientVolume);
  });

  if (state.docs.length === 0) $("empty-state").hidden = false;

  // Library was damaged/recovered at startup: say so, plainly, once.
  if (state.appInfo.startupNotice) toast(state.appInfo.startupNotice, "error", 14000);

  // "Open with Lumen" / `Lumen.exe book.pdf`
  const launched = await api.launchFile().catch(() => null);
  if (launched) void openPath(launched);
}

function renderRecentStrip(): void {
  const strip = $("recent-strip");
  const recent = state.docs.slice(0, 3);
  strip.innerHTML = "";
  if (!recent.length) return;
  const label = document.createElement("div");
  label.className = "recent-strip__label";
  label.textContent = t("recentDocs");
  strip.append(label);
  for (const record of recent) {
    const row = document.createElement("button");
    row.className = "item";
    row.type = "button";
    const title = document.createElement("div");
    title.className = "item__body";
    title.innerHTML = `<div class="item__title"></div><div class="item__meta"></div>`;
    title.querySelector(".item__title")!.textContent = record.title;
    title.querySelector(".item__meta")!.textContent = `${t("page")} ${record.lastPage}/${record.numPages}`;
    row.append(title);
    row.addEventListener("click", () => void actions.openRecord(record));
    strip.append(row);
  }
}

/** Test-only inspection handle (`?e2e` in the URL). Never present in normal use. */
if (new URLSearchParams(location.search).has("e2e")) {
  (window as unknown as Record<string, unknown>).__lumen = {
    state, viewer, actions, breakSnapshot, updateSettings, comfort: comfortSnapshot, comfortAdherence,
  };
}

void boot().catch((error) => {
  console.error("boot failed", error);
  document.body.innerHTML = `<pre style="padding:24px;color:#d17d7d">${String(error)}</pre>`;
});
