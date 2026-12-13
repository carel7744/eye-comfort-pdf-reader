import "./style.css";
import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { applyLang, STRINGS, type Lang } from "./i18n";
import {
  loadSettings, saveSettings, loadDocState, saveDocState, docIdFor, kvGet, kvSet,
  DEFAULT_SETTINGS,
  type Settings, type DocState, type Highlight, type Stroke,
  type MarkerKind,
} from "./storage";
import { StatsTracker, formatDuration, aggregateStats } from "./stats";
import {
  summarize, keyConcepts, generateFlashcards, flashcardsToMarkdown,
  flashcardsToAnkiTsv, searchNotes, normalizeText, type Flashcard,
} from "./study";
import { loadLibrary, saveLibrary, upsertRecent, progressPct, type RecentDoc } from "./library";
import { toast, withBusy } from "./toast";
import { AmbientPlayer, type AmbientKind } from "./ambient";
import { exportMarkdown, exportAnnotatedPdf } from "./export";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const t = () => STRINGS[settings.lang];

let settings: Settings = { ...DEFAULT_SETTINGS };

/* ---------------- tabs ---------------- */

interface TocNode { title: string; page: number | null; items: TocNode[] }

interface Tab {
  id: string;
  name: string;
  pdf: pdfjs.PDFDocumentProxy;
  docId: string;
  state: DocState;
  page: number;
  scale: number;
  fitWidth: boolean;
  toc: TocNode[];
  thumbNodes: HTMLElement[] | null;
  bytes: ArrayBuffer; // original file bytes, for annotated-copy export
  textCache: Map<number, string>; // page -> extracted text (study tools)
  ocrTexts: Map<number, string>; // page -> OCR text (this session)
}

const tabs: Tab[] = [];
let activeTab: Tab | null = null;
let library: RecentDoc[] = [];
let flashcards: Flashcard[] = [];
const CARDS_KEY = "ecpr:flashcards";

function persistCards(): void { void kvSet(CARDS_KEY, JSON.stringify(flashcards)); }

function touchLibrary(tab: Tab): void {
  library = upsertRecent(library, {
    docId: tab.docId, name: tab.name, numPages: tab.pdf.numPages,
    lastPage: tab.page, visitedPages: tab.state.visitedPages,
    lastOpened: Date.now(),
  });
  saveLibrary(library);
  renderRecent();
}
let renderToken = 0;

// Convenience accessors for the active tab (kept in sync by switchTab).
const pdf = () => activeTab?.pdf ?? null;
const docState = () => activeTab?.state ?? null;
const currentPage = () => activeTab?.page ?? 1;

function persistSettings(): void { saveSettings(settings); }
function persistDoc(tab: Tab | null = activeTab): void {
  if (tab) saveDocState(tab.docId, tab.state);
}

/* ---------------- settings / theme / page adjustments ---------------- */

function applySettings(): void {
  document.documentElement.dataset.theme = settings.theme;
  ($("theme-select") as HTMLSelectElement).value = settings.theme;
  ($("adj-brightness") as HTMLInputElement).value = String(settings.brightness);
  ($("adj-warmth") as HTMLInputElement).value = String(settings.warmth);
  ($("adj-contrast") as HTMLInputElement).value = String(settings.contrast);
  ($("adj-gray") as HTMLInputElement).checked = settings.grayscale;
  ($("break-interval") as HTMLInputElement).value = String(settings.breakIntervalMin);
  ($("break-duration") as HTMLInputElement).value = String(settings.breakDurationSec);
  ($("focus-minutes") as HTMLSelectElement).value = String(settings.focusMinutes);
  const root = document.documentElement.style;
  root.setProperty("--custom-bg", settings.customBg);
  root.setProperty("--custom-text", settings.customText);
  root.setProperty("--custom-accent", settings.customAccent);
  root.setProperty("--custom-contrast", String(settings.customContrast));
  ($("custom-bg") as HTMLInputElement).value = settings.customBg;
  ($("custom-text") as HTMLInputElement).value = settings.customText;
  ($("custom-accent") as HTMLInputElement).value = settings.customAccent;
  ($("custom-contrast") as HTMLInputElement).value = String(settings.customContrast);
  ($("reading-width") as HTMLInputElement).value = String(settings.readingWidth);
  ($("ambient-kind") as HTMLSelectElement).value = settings.ambient;
  ($("ambient-volume") as HTMLInputElement).value = String(Math.round(settings.ambientVolume * 100));
  applyPageFilter();
  applyLang(settings.lang);
}

function applyPageFilter(): void {
  const canvas = $("page-canvas") as HTMLCanvasElement;
  canvas.style.filter =
    `brightness(${settings.brightness}%) contrast(${settings.contrast}%) ` +
    `sepia(${settings.warmth}%) saturate(${100 + settings.warmth * 0.4}%) ` +
    `grayscale(${settings.grayscale ? 100 : 0}%)`;
}

/* ---------------- document open / tabs ---------------- */

async function openFile(file: File): Promise<void> {
  const docId = docIdFor(file);
  const existing = tabs.find((tb) => tb.docId === docId);
  if (existing) { await switchTab(existing); return; }
  let doc: pdfjs.PDFDocumentProxy;
  let data: ArrayBuffer;
  try {
    data = await file.arrayBuffer();
    doc = await pdfjs.getDocument({
      data: data.slice(0),
      // Bundled offline (scripts/copy-pdfjs-assets.mjs) — needed for correct
      // rendering of many non-Latin, including Persian, PDFs.
      cMapUrl: "/pdfjs/cmaps/",
      cMapPacked: true,
      standardFontDataUrl: "/pdfjs/standard_fonts/",
    }).promise;
  } catch (err) {
    console.error(err);
    toast(t().openError, "error");
    return;
  }
  const state = await loadDocState(docId);
  const tab: Tab = {
    id: crypto.randomUUID(),
    name: file.name,
    pdf: doc,
    docId,
    state,
    page: Math.min(Math.max(1, state.lastPage), doc.numPages),
    scale: 1.25,
    fitWidth: true,
    toc: await loadToc(doc),
    thumbNodes: null,
    bytes: data,
    textCache: new Map(),
    ocrTexts: new Map(),
  };
  tabs.push(tab);
  touchLibrary(tab);
  await switchTab(tab);
}

async function openFiles(files: FileList | File[]): Promise<void> {
  const pdfs = Array.from(files).filter(
    (f) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf"));
  if (!pdfs.length) return;
  await withBusy(t().opening, async () => {
    for (const f of pdfs) await openFile(f);
  });
}

function renderTabBar(): void {
  const bar = $("tab-bar");
  bar.hidden = tabs.length === 0;
  bar.innerHTML = "";
  for (const tab of tabs) {
    const el = document.createElement("div");
    el.className = "doc-tab" + (tab === activeTab ? " active" : "");
    const label = document.createElement("span");
    label.className = "doc-tab-label";
    label.textContent = tab.name;
    label.title = tab.name;
    const close = document.createElement("button");
    close.className = "doc-tab-close";
    close.textContent = "✕";
    close.title = t().closeTab;
    close.addEventListener("click", (e) => { e.stopPropagation(); void closeTab(tab); });
    el.append(label, close);
    el.addEventListener("click", () => void switchTab(tab));
    bar.append(el);
  }
}

async function switchTab(tab: Tab): Promise<void> {
  persistDoc();
  activeTab = tab;
  renderTabBar();
  $("doc-title").textContent = tab.name;
  document.title = `${tab.name} — Eye-Comfort PDF Study Reader`;
  $("empty-state").hidden = true;
  $("page-wrap").hidden = false;
  $("page-count").textContent = `/ ${tab.pdf.numPages}`;
  $("search-results").innerHTML = "";
  $("search-status").textContent = "";
  await renderThumbnails(tab);
  renderToc();
  refreshSidebarLists();
  await renderPage();
}

async function closeTab(tab: Tab): Promise<void> {
  persistDoc(tab);
  const i = tabs.indexOf(tab);
  if (i < 0) return;
  tabs.splice(i, 1);
  void tab.pdf.destroy();
  if (activeTab !== tab) { renderTabBar(); return; }
  activeTab = null;
  const next = tabs[Math.min(i, tabs.length - 1)];
  if (next) { await switchTab(next); return; }
  renderTabBar();
  $("doc-title").textContent = "";
  document.title = "Eye-Comfort PDF Study Reader";
  $("empty-state").hidden = false;
  $("page-wrap").hidden = true;
  $("page-count").textContent = "/ –";
  $("thumbs").innerHTML = "";
  renderToc();
  refreshSidebarLists();
}

/* ---------------- table of contents ---------------- */

async function loadToc(doc: pdfjs.PDFDocumentProxy): Promise<TocNode[]> {
  try {
    const outline = await doc.getOutline();
    if (!outline?.length) return [];
    const walk = async (items: any[]): Promise<TocNode[]> => {
      const out: TocNode[] = [];
      for (const item of items) {
        let page: number | null = null;
        try {
          let dest = item.dest;
          if (typeof dest === "string") dest = await doc.getDestination(dest);
          if (Array.isArray(dest) && dest[0]) {
            page = (await doc.getPageIndex(dest[0])) + 1;
          }
        } catch { /* unresolvable destination -> non-clickable entry */ }
        out.push({
          title: String(item.title ?? "").trim() || "—",
          page,
          items: item.items?.length ? await walk(item.items) : [],
        });
      }
      return out;
    };
    return await walk(outline);
  } catch {
    return [];
  }
}

function renderToc(): void {
  const wrap = $("toc-list");
  wrap.innerHTML = "";
  const toc = activeTab?.toc ?? [];
  if (!toc.length) {
    wrap.innerHTML = `<p class="muted">${t().noToc}</p>`;
    return;
  }
  const build = (nodes: TocNode[], depth: number): HTMLElement => {
    const ul = document.createElement("ul");
    ul.className = "toc-tree";
    for (const node of nodes) {
      const li = document.createElement("li");
      const row = document.createElement("div");
      row.className = "toc-row" + (node.page ? " clickable" : "");
      row.style.paddingInlineStart = `${8 + depth * 14}px`;
      const title = document.createElement("span");
      title.textContent = node.title;
      row.append(title);
      if (node.page) {
        const pg = document.createElement("span");
        pg.className = "pg";
        pg.textContent = String(node.page);
        row.append(pg);
        row.addEventListener("click", () => goToPage(node.page!));
      }
      li.append(row);
      if (node.items.length) li.append(build(node.items, depth + 1));
      ul.append(li);
    }
    return ul;
  };
  wrap.append(build(toc, 0));
}

/* ---------------- page render ---------------- */

async function renderPage(): Promise<void> {
  const tab = activeTab;
  if (!tab) return;
  const token = ++renderToken;
  const page = await tab.pdf.getPage(tab.page);
  if (token !== renderToken || tab !== activeTab) return;

  if (tab.fitWidth) {
    const base = page.getViewport({ scale: 1 });
    const available = ($("reader").clientWidth - 60) * (settings.readingWidth / 100);
    tab.scale = Math.max(0.3, Math.min(3, available / base.width));
  }
  const viewport = page.getViewport({ scale: tab.scale });
  const canvas = $("page-canvas") as HTMLCanvasElement;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.floor(viewport.width * dpr);
  canvas.height = Math.floor(viewport.height * dpr);
  canvas.style.width = `${viewport.width}px`;
  canvas.style.height = `${viewport.height}px`;
  const ctx = canvas.getContext("2d")!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  await page.render({ canvasContext: ctx, viewport }).promise;
  if (token !== renderToken || tab !== activeTab) return;
  applyPageFilter();

  const textLayer = $("text-layer");
  textLayer.innerHTML = "";
  textLayer.style.setProperty("--scale-factor", String(tab.scale));
  const tl = new pdfjs.TextLayer({
    textContentSource: page.streamTextContent(),
    container: textLayer,
    viewport,
  });
  await tl.render();
  if (token !== renderToken || tab !== activeTab) return;

  sizeInkLayer(viewport.width, viewport.height);
  drawHighlights(viewport.width, viewport.height);
  drawStrokes();
  ($("page-input") as HTMLInputElement).value = String(tab.page);
  $("zoom-label").textContent = `${Math.round(tab.scale * 100)}%`;
  $("btn-bookmark").textContent = tab.state.bookmarks.includes(tab.page) ? "★" : "☆";
  $("btn-bookmark").classList.toggle("marked", tab.state.bookmarks.includes(tab.page));
  document.querySelectorAll<HTMLButtonElement>(".marker-toggle").forEach((btn) => {
    const kind = btn.dataset.kind as MarkerKind;
    btn.classList.toggle("marked",
      tab.state.markers.some((m) => m.page === tab.page && m.kind === kind));
  });
  ($("page-note") as HTMLTextAreaElement).value = tab.state.notes[String(tab.page)] ?? "";
  $("note-label").textContent = `${t().noteForPage} — ${t().page} ${tab.page}`;
  tab.state.lastPage = tab.page;
  if (!tab.state.visitedPages.includes(tab.page)) {
    tab.state.visitedPages.push(tab.page);
    touchLibrary(tab);
  }
  persistDoc(tab);
  stats.pageViewed(tab.docId, tab.page);
  document.querySelectorAll(".thumb").forEach((el, i) =>
    el.classList.toggle("current", i + 1 === tab.page));
}

async function renderThumbnails(tab: Tab): Promise<void> {
  const wrap = $("thumbs");
  wrap.innerHTML = "";
  if (tab.thumbNodes) {
    for (const node of tab.thumbNodes) wrap.append(node);
    return;
  }
  const nodes: HTMLElement[] = [];
  for (let n = 1; n <= tab.pdf.numPages; n++) {
    const page = await tab.pdf.getPage(n);
    const vp = page.getViewport({ scale: 0.22 });
    const canvas = document.createElement("canvas");
    canvas.width = vp.width; canvas.height = vp.height;
    await page.render({ canvasContext: canvas.getContext("2d")!, viewport: vp }).promise;
    const div = document.createElement("div");
    div.className = "thumb";
    div.append(canvas);
    const label = document.createElement("span");
    label.textContent = String(n);
    div.append(label);
    div.addEventListener("click", () => { if (activeTab === tab) goToPage(n); });
    nodes.push(div);
    if (activeTab === tab) wrap.append(div);
  }
  tab.thumbNodes = nodes;
}

function goToPage(n: number): void {
  if (!activeTab) return;
  activeTab.page = Math.min(Math.max(1, n), activeTab.pdf.numPages);
  void renderPage();
  $("reader").scrollTop = 0;
}

/* ---------------- highlights ---------------- */

function drawHighlights(width: number, height: number): void {
  const layer = $("highlight-layer");
  layer.innerHTML = "";
  const state = docState();
  if (!state) return;
  for (const hl of state.highlights.filter((h) => h.page === currentPage())) {
    for (const r of hl.rects) {
      const div = document.createElement("div");
      div.className = "hl-rect";
      div.style.left = `${r.x * width}px`;
      div.style.top = `${r.y * height}px`;
      div.style.width = `${r.w * width}px`;
      div.style.height = `${r.h * height}px`;
      div.style.background = hl.color;
      layer.append(div);
    }
  }
}

let pendingSelection: { text: string; rects: Highlight["rects"] } | null = null;
let lastSelectionText = "";

function onSelectionEnd(): void {
  const pop = $("highlight-pop");
  const sel = window.getSelection();
  if (annotateMode || !sel || sel.isCollapsed || !pdf()) { pop.hidden = true; return; }
  const range = sel.getRangeAt(0);
  const box = $("page-box").getBoundingClientRect();
  if (!box.width) return;
  const rects = Array.from(range.getClientRects())
    .filter((r) => r.width > 1 && r.height > 1)
    .map((r) => ({
      x: (r.left - box.left) / box.width,
      y: (r.top - box.top) / box.height,
      w: r.width / box.width,
      h: r.height / box.height,
    }));
  if (!rects.length) { pop.hidden = true; return; }
  lastSelectionText = sel.toString().trim();
  pendingSelection = { text: lastSelectionText.slice(0, 500), rects };
  const last = range.getBoundingClientRect();
  pop.hidden = false;
  pop.style.left = `${Math.min(last.left, window.innerWidth - 230)}px`;
  pop.style.top = `${Math.max(8, last.top - 48)}px`;
}

document.querySelectorAll<HTMLButtonElement>(".swatch").forEach((btn) => {
  btn.addEventListener("click", () => {
    const state = docState();
    if (!pendingSelection || !state) return;
    state.highlights.push({
      id: crypto.randomUUID(),
      page: currentPage(),
      color: btn.dataset.color!,
      text: pendingSelection.text,
      rects: pendingSelection.rects,
      createdAt: Date.now(),
    });
    persistDoc();
    pendingSelection = null;
    $("highlight-pop").hidden = true;
    window.getSelection()?.removeAllRanges();
    void renderPage();
    refreshSidebarLists();
  });
});

/* ---------------- freehand annotation brush ---------------- */

let annotateMode = false;
let brushTool: "pen" | "highlighter" | "eraser" = "pen";
let liveStroke: Stroke | null = null;
let inkWidth = 0;
let inkHeight = 0;

function sizeInkLayer(width: number, height: number): void {
  inkWidth = width; inkHeight = height;
  const ink = $("ink-layer") as HTMLCanvasElement;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  ink.width = Math.floor(width * dpr);
  ink.height = Math.floor(height * dpr);
  ink.style.width = `${width}px`;
  ink.style.height = `${height}px`;
  ink.getContext("2d")!.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function drawStroke(ctx: CanvasRenderingContext2D, s: Stroke): void {
  if (s.points.length < 1) return;
  ctx.save();
  ctx.globalAlpha = s.opacity;
  ctx.globalCompositeOperation = s.tool === "highlighter" ? "multiply" : "source-over";
  ctx.strokeStyle = s.color;
  ctx.fillStyle = s.color;
  ctx.lineWidth = Math.max(0.5, s.width * inkWidth);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const pts = s.points.map((p) => ({ x: p.x * inkWidth, y: p.y * inkHeight }));
  if (pts.length === 1) {
    ctx.beginPath();
    ctx.arc(pts[0].x, pts[0].y, ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.stroke();
  }
  ctx.restore();
}

function drawStrokes(): void {
  const ink = $("ink-layer") as HTMLCanvasElement;
  const ctx = ink.getContext("2d")!;
  ctx.clearRect(0, 0, inkWidth, inkHeight);
  const state = docState();
  if (!state) return;
  for (const s of state.strokes.filter((x) => x.page === currentPage())) drawStroke(ctx, s);
  if (liveStroke) drawStroke(ctx, liveStroke);
}

function inkPoint(e: PointerEvent): { x: number; y: number } {
  const box = ($("ink-layer") as HTMLCanvasElement).getBoundingClientRect();
  return {
    x: Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)),
    y: Math.min(1, Math.max(0, (e.clientY - box.top) / box.height)),
  };
}

function eraseAt(p: { x: number; y: number }): void {
  const state = docState();
  if (!state) return;
  const threshold = 14 / Math.max(1, inkWidth); // ~14px in page-relative units
  const before = state.strokes.length;
  state.strokes = state.strokes.filter((s) => {
    if (s.page !== currentPage()) return true;
    return !s.points.some((pt) =>
      Math.hypot((pt.x - p.x) * inkWidth, (pt.y - p.y) * inkHeight) < 14 + s.width * inkWidth / 2);
  });
  void threshold;
  if (state.strokes.length !== before) { persistDoc(); drawStrokes(); }
}

function setAnnotateMode(on: boolean): void {
  annotateMode = on;
  $("annotate-bar").hidden = !on;
  $("page-box").classList.toggle("annotating", on);
  $("btn-annotate").classList.toggle("marked", on);
  if (on) { $("highlight-pop").hidden = true; window.getSelection()?.removeAllRanges(); }
}

function initBrush(): void {
  const ink = $("ink-layer") as HTMLCanvasElement;
  ink.addEventListener("pointerdown", (e) => {
    if (!annotateMode || !activeTab) return;
    e.preventDefault();
    ink.setPointerCapture(e.pointerId);
    const p = inkPoint(e);
    if (brushTool === "eraser") { eraseAt(p); return; }
    const size = Number(($("brush-size") as HTMLInputElement).value) || 3;
    const opacity = (Number(($("brush-opacity") as HTMLInputElement).value) || 90) / 100;
    liveStroke = {
      id: crypto.randomUUID(),
      page: currentPage(),
      tool: brushTool,
      color: ($("brush-color") as HTMLInputElement).value,
      width: (brushTool === "highlighter" ? size * 4 : size) / Math.max(1, inkWidth),
      opacity: brushTool === "highlighter" ? Math.min(opacity, 0.45) : opacity,
      points: [p],
      createdAt: Date.now(),
    };
    drawStrokes();
  });
  ink.addEventListener("pointermove", (e) => {
    if (!annotateMode || !activeTab) return;
    if (brushTool === "eraser") {
      if (e.buttons) eraseAt(inkPoint(e));
      return;
    }
    if (!liveStroke) return;
    const p = inkPoint(e);
    const last = liveStroke.points[liveStroke.points.length - 1];
    if (Math.hypot(p.x - last.x, p.y - last.y) > 0.0015) {
      liveStroke.points.push(p);
      drawStrokes();
    }
  });
  const finish = () => {
    const state = docState();
    if (liveStroke && state) {
      state.strokes.push(liveStroke);
      persistDoc();
    }
    liveStroke = null;
    drawStrokes();
  };
  ink.addEventListener("pointerup", finish);
  ink.addEventListener("pointercancel", finish);

  document.querySelectorAll<HTMLButtonElement>(".tool-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      brushTool = btn.dataset.tool as typeof brushTool;
      document.querySelectorAll(".tool-btn").forEach((b) =>
        b.classList.toggle("active", b === btn));
    });
  });
  $("btn-clear-ink").addEventListener("click", () => {
    const state = docState();
    if (!state) return;
    state.strokes = state.strokes.filter((s) => s.page !== currentPage());
    persistDoc();
    drawStrokes();
  });
  $("btn-annotate").addEventListener("click", () => setAnnotateMode(!annotateMode));
}

/* ---------------- markers ---------------- */

const MARKER_ICON: Record<MarkerKind, string> = {
  important: "❗", question: "❓", review: "🔁",
};

function toggleMarker(kind: MarkerKind): void {
  const state = docState();
  if (!state) return;
  const i = state.markers.findIndex((m) => m.page === currentPage() && m.kind === kind);
  if (i >= 0) state.markers.splice(i, 1);
  else state.markers.push({ id: crypto.randomUUID(), page: currentPage(), kind, createdAt: Date.now() });
  persistDoc();
  refreshSidebarLists();
  void renderPage();
}

/* ---------------- print (current page) ---------------- */

function printCurrentPage(): void {
  if (!activeTab) return;
  const pageCanvas = $("page-canvas") as HTMLCanvasElement;
  const ink = $("ink-layer") as HTMLCanvasElement;
  const out = document.createElement("canvas");
  out.width = pageCanvas.width;
  out.height = pageCanvas.height;
  const ctx = out.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(pageCanvas, 0, 0);
  // Highlights (multiply, matching on-screen look)
  const state = docState();
  if (state) {
    ctx.save();
    ctx.globalCompositeOperation = "multiply";
    ctx.globalAlpha = 0.45;
    for (const hl of state.highlights.filter((h) => h.page === currentPage())) {
      ctx.fillStyle = hl.color;
      for (const r of hl.rects) {
        ctx.fillRect(r.x * out.width, r.y * out.height, r.w * out.width, r.h * out.height);
      }
    }
    ctx.restore();
  }
  if (ink.width) ctx.drawImage(ink, 0, 0, out.width, out.height);
  const area = $("print-area");
  area.innerHTML = "";
  const img = document.createElement("img");
  img.src = out.toDataURL("image/png");
  img.alt = `${activeTab.name} — ${t().page} ${currentPage()}`;
  area.append(img);
  window.print();
}

/* ---------------- sidebar lists ---------------- */

function refreshSidebarLists(): void {
  const state = docState();
  const marks = $("bookmark-list");
  const markerList = $("marker-list");
  marks.innerHTML = "";
  markerList.innerHTML = "";
  if (!state) {
    marks.innerHTML = `<li class="muted">${t().noBookmarks}</li>`;
    markerList.innerHTML = `<li class="muted">${t().noMarkers}</li>`;
    $("highlight-list").innerHTML = "";
    return;
  }
  if (!state.bookmarks.length) {
    marks.innerHTML = `<li class="muted">${t().noBookmarks}</li>`;
  }
  for (const p of [...state.bookmarks].sort((a, b) => a - b)) {
    const li = document.createElement("li");
    li.innerHTML = `<span class="pg">${t().page} ${p}</span>`;
    li.addEventListener("click", () => goToPage(p));
    marks.append(li);
  }
  if (!state.markers.length) {
    markerList.innerHTML = `<li class="muted">${t().noMarkers}</li>`;
  }
  for (const m of [...state.markers].sort((a, b) => a.page - b.page)) {
    const li = document.createElement("li");
    li.className = "marker-item";
    const label = document.createElement("span");
    label.textContent = `${MARKER_ICON[m.kind]} ${t()[m.kind]} — ${t().page} ${m.page}`;
    const del = document.createElement("button");
    del.className = "hl-del"; del.textContent = "✕";
    del.addEventListener("click", (e) => {
      e.stopPropagation();
      state.markers = state.markers.filter((x) => x.id !== m.id);
      persistDoc(); refreshSidebarLists(); void renderPage();
    });
    li.append(label, del);
    li.addEventListener("click", () => goToPage(m.page));
    markerList.append(li);
  }
  const hlList = $("highlight-list");
  hlList.innerHTML = `<h3>${t().highlights} (${state.highlights.length})</h3>`;
  for (const hl of [...state.highlights].sort((a, b) => a.page - b.page)) {
    const row = document.createElement("div");
    row.className = "hl-item";
    const dot = document.createElement("span");
    dot.className = "hl-dot"; dot.style.background = hl.color;
    const txt = document.createElement("span");
    txt.textContent = `${t().page} ${hl.page} — ${hl.text.slice(0, 90)}`;
    const del = document.createElement("button");
    del.className = "hl-del"; del.textContent = "✕"; del.title = "Delete highlight";
    del.addEventListener("click", (e) => {
      e.stopPropagation();
      state.highlights = state.highlights.filter((h) => h.id !== hl.id);
      persistDoc(); refreshSidebarLists(); void renderPage();
    });
    row.append(dot, txt, del);
    row.addEventListener("click", () => goToPage(hl.page));
    hlList.append(row);
  }
}

/* ---------------- search ---------------- */

async function searchPdf(query: string): Promise<void> {
  const list = $("search-results");
  const status = $("search-status");
  list.innerHTML = "";
  const doc = pdf();
  if (!doc || query.trim().length < 2) { status.textContent = ""; return; }
  status.textContent = t().searching;
  const q = query.trim().toLowerCase();
  let total = 0;
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const tc = await page.getTextContent();
    const text = tc.items.map((i) => ("str" in i ? i.str : "")).join(" ");
    let idx = text.toLowerCase().indexOf(q);
    while (idx !== -1 && total < 200) {
      total++;
      const li = document.createElement("li");
      const snippet = text.slice(Math.max(0, idx - 40), idx + q.length + 60);
      li.innerHTML = `<span class="pg">${t().page} ${n}</span> …${escapeHtml(snippet)}…`;
      li.addEventListener("click", () => goToPage(n));
      list.append(li);
      idx = text.toLowerCase().indexOf(q, idx + q.length);
    }
  }
  // OCR text (scanned pages recognised this session) is searchable too.
  if (activeTab) {
    for (const [page, text] of [...activeTab.ocrTexts].sort((a, b) => a[0] - b[0])) {
      let idx = text.toLowerCase().indexOf(q);
      while (idx !== -1 && total < 200) {
        total++;
        const li = document.createElement("li");
        const snippet = text.slice(Math.max(0, idx - 40), idx + q.length + 60);
        li.innerHTML = `<span class="pg">${t().page} ${page} · OCR</span> …${escapeHtml(snippet)}…`;
        li.addEventListener("click", () => goToPage(page));
        list.append(li);
        idx = text.toLowerCase().indexOf(q, idx + q.length);
      }
    }
  }
  status.textContent = total ? `${total} ${t().matches}` : t().noResults;
  switchSideTab("results");
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

/* ---------------- break reminders (mandatory overlay) ---------------- */

let breakTimer: number | undefined;
let nextBreakAt = 0;

function scheduleBreak(): void {
  window.clearTimeout(breakTimer);
  const ms = Math.max(0.05, settings.breakIntervalMin) * 60_000;
  nextBreakAt = Date.now() + ms;
  breakTimer = window.setTimeout(startBreak, ms);
  updateBreakHint();
}

function updateBreakHint(): void {
  const mins = Math.max(0, Math.round((nextBreakAt - Date.now()) / 60_000));
  $("break-next").textContent = `${t().nextBreakIn} ~${mins} ${t().min}`;
}

let onBreak = false;
function startBreak(): void {
  const overlay = $("break-overlay");
  overlay.hidden = false;
  onBreak = true;
  let left = Math.max(5, Math.round(settings.breakDurationSec));
  $("break-countdown").textContent = String(left);
  const tick = window.setInterval(() => {
    left--;
    $("break-countdown").textContent = String(Math.max(0, left));
    if (left <= 0) {
      window.clearInterval(tick);
      overlay.hidden = true;
      onBreak = false;
      scheduleBreak();
    }
  }, 1000);
}

/* ---------------- focus timer ---------------- */

let focusLeft = settings.focusMinutes * 60;
let focusTimer: number | undefined;

function drawFocus(): void {
  const m = Math.floor(focusLeft / 60), s = focusLeft % 60;
  $("focus-display").textContent = `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  $("focus-toggle").textContent = focusTimer ? t().pause : t().start;
}

function toggleFocus(): void {
  if (focusTimer) {
    window.clearInterval(focusTimer); focusTimer = undefined;
  } else {
    if (focusLeft <= 0) focusLeft = settings.focusMinutes * 60;
    focusTimer = window.setInterval(() => {
      focusLeft--;
      if (focusLeft <= 0) {
        focusLeft = 0;
        window.clearInterval(focusTimer); focusTimer = undefined;
      }
      drawFocus();
    }, 1000);
  }
  drawFocus();
}

/* ---------------- study stats / ambient / fullscreen (v0.3) ---------------- */

const stats = new StatsTracker();
const ambient = new AmbientPlayer();

function renderStats(): void {
  const panel = $("stats-panel");
  const today = stats.todayStats;
  const sessions = [...stats.stats.sessions].reverse().slice(0, 8);
  const dateFmt = new Intl.DateTimeFormat(settings.lang === "fa" ? "fa-IR" : "en-GB",
    { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  panel.innerHTML =
    `<div class="stat-line"><span>${t().statsToday}</span><strong>${formatDuration(today.seconds)} · ${today.pages} ${t().statsPages}</strong></div>` +
    `<div class="stat-line"><span>${t().statsTotal}</span><strong>${formatDuration(stats.totalSeconds)} · ${stats.totalPages} ${t().statsPages}</strong></div>` +
    `<div class="stat-line"><span>${t().streak}</span><strong>${aggregateStats(stats.stats).streakDays}</strong></div>` +
    `<div class="stat-line"><span>${t().avgSession}</span><strong>${formatDuration(aggregateStats(stats.stats).avgSessionSeconds)}</strong></div>` +
    `<div style="margin-top:8px"><strong>${t().statsSessions}</strong></div>` +
    (sessions.length
      ? `<ul>${sessions.map((x) =>
          `<li>${dateFmt.format(new Date(x.start))} — ${formatDuration(x.seconds)} · ${x.pages} ${t().statsPages}` +
          (x.doc ? `<br><span>${escapeHtml(x.doc)}</span>` : "") + `</li>`).join("")}</ul>`
      : `<p>${t().statsNone}</p>`);
}

async function setAmbient(kind: AmbientKind): Promise<void> {
  settings.ambient = kind;
  persistSettings();
  await ambient.play(kind, settings.ambientVolume);
}

async function toggleFullscreen(): Promise<void> {
  const turningOn = !document.body.classList.contains("distraction-free");
  document.body.classList.toggle("distraction-free", turningOn);
  try {
    if (turningOn && !document.fullscreenElement) {
      await document.documentElement.requestFullscreen();
    } else if (!turningOn && document.fullscreenElement) {
      await document.exitFullscreen();
    }
  } catch { /* fullscreen API unavailable: chrome-hiding class still applies */ }
  if (activeTab?.fitWidth) window.setTimeout(() => void renderPage(), 60);
}

function toggleHelp(force?: boolean): void {
  const overlay = $("shortcuts-overlay");
  overlay.hidden = force !== undefined ? !force : !overlay.hidden;
}


/* ---------------- study tools / flashcards / OCR / library (v0.4) ---------------- */

async function getPageText(tab: Tab, page: number): Promise<string> {
  const cached = tab.textCache.get(page);
  if (cached !== undefined) return cached;
  const p = await tab.pdf.getPage(page);
  const tc = await p.getTextContent();
  const text = tc.items.map((i) => ("str" in i ? i.str : "")).join(" ");
  tab.textCache.set(page, text);
  return text;
}

function studyOut(html: string): void { $("study-output").innerHTML = html; }

async function showSummary(source: "page" | "selection"): Promise<void> {
  if (!activeTab) { toast(t().needDoc, "error"); return; }
  let text = "";
  if (source === "selection") {
    text = lastSelectionText || window.getSelection()?.toString().trim() || "";
    if (!text) { toast(t().noSelection, "error"); return; }
  } else {
    text = await getPageText(activeTab, activeTab.page);
    if (!text.trim() && activeTab.ocrTexts.has(activeTab.page)) {
      text = activeTab.ocrTexts.get(activeTab.page)!;
    }
  }
  const { sentences, sourceSentences } = summarize(text, 5);
  if (!sentences.length) { toast(t().noResults, "error"); return; }
  studyOut(
    `<h3>${t().summaryOf}</h3>` +
    sentences.map((x) => `<p>${escapeHtml(x)}</p>`).join("") +
    `<p class="muted small">${sentences.length} ${t().fromSentences} ${sourceSentences}</p>`);
}

async function showConcepts(): Promise<void> {
  if (!activeTab) { toast(t().needDoc, "error"); return; }
  let text = await getPageText(activeTab, activeTab.page);
  if (!text.trim() && activeTab.ocrTexts.has(activeTab.page)) {
    text = activeTab.ocrTexts.get(activeTab.page)!;
  }
  const concepts = keyConcepts(text, 12);
  if (!concepts.length) { toast(t().noResults, "error"); return; }
  studyOut(`<h3>${t().conceptsTitle}</h3>` + concepts.map((c) =>
    `<div class="concept-item"><span class="term">${escapeHtml(c.term)}</span> ` +
    `<span class="muted">×${c.count}</span>` +
    (c.context ? `<div class="ctx">${escapeHtml(c.context)}</div>` : "") +
    `</div>`).join(""));
}

function addCards(inputs: { text: string; source: string; page: number }[]): void {
  const made = generateFlashcards(inputs, () => crypto.randomUUID());
  const existing = new Set(flashcards.map((c) => normalizeText(c.front)));
  const fresh = made.filter((c) => !existing.has(normalizeText(c.front)));
  flashcards.push(...fresh);
  persistCards();
  renderCards();
  toast(`${fresh.length} ${t().cardsMade}`, fresh.length ? "success" : "info");
  if (fresh.length) switchSideTab("cards");
}

function renderCards(): void {
  const list = $("card-list");
  if (!flashcards.length) {
    list.innerHTML = `<p class="empty-note">${t().noCards}</p>`;
    return;
  }
  list.innerHTML = `<h3>${t().cardsTitle} (${flashcards.length})</h3>`;
  for (const card of [...flashcards].reverse()) {
    const row = document.createElement("div");
    row.className = "card-item";
    const front = document.createElement("div");
    front.className = "front";
    front.textContent = card.front;
    const meta = document.createElement("div");
    meta.className = "meta";
    const metaText = document.createElement("span");
    metaText.textContent =
      `${card.source} · ${t().page} ${card.page} · ${t().knownLabel} ${card.known} · ${t().unknownLabel} ${card.unknown}`;
    const del = document.createElement("button");
    del.className = "hl-del";
    del.textContent = "✕";
    del.title = t().deleteCard;
    del.setAttribute("aria-label", t().deleteCard);
    del.addEventListener("click", () => {
      flashcards = flashcards.filter((c) => c.id !== card.id);
      persistCards(); renderCards();
    });
    meta.append(metaText, del);
    row.append(front, meta);
    list.append(row);
  }
}

/* Flashcard review: weakest cards first (unknown - known, then oldest). */
let reviewQueue: Flashcard[] = [];
let reviewIndex = 0;
let reviewFlipped = false;

function startReview(): void {
  if (!flashcards.length) { toast(t().noCards, "error"); return; }
  reviewQueue = [...flashcards].sort((a, b) =>
    (b.unknown - b.known) - (a.unknown - a.known) ||
    (a.lastReviewed ?? 0) - (b.lastReviewed ?? 0));
  reviewIndex = 0;
  $("review-box").hidden = false;
  showReviewCard();
}

function showReviewCard(): void {
  const card = reviewQueue[reviewIndex];
  if (!card) {
    $("review-count").textContent = t().reviewDone;
    $("flashcard-front").textContent = "🎉";
    $("flashcard-back").hidden = true;
    return;
  }
  reviewFlipped = false;
  $("review-count").textContent = `${t().cardOf} ${reviewIndex + 1} ${t().of} ${reviewQueue.length}`;
  $("flashcard-front").textContent = card.front;
  $("flashcard-back").textContent = card.back;
  $("flashcard-back").hidden = true;
}

function flipCard(): void {
  reviewFlipped = !reviewFlipped;
  $("flashcard-back").hidden = !reviewFlipped;
}

function gradeCard(known: boolean): void {
  const card = reviewQueue[reviewIndex];
  if (!card) return;
  if (known) card.known++; else card.unknown++;
  card.lastReviewed = Date.now();
  persistCards();
  reviewIndex++;
  showReviewCard();
  renderCards();
}

function downloadText(filename: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/* OCR: render the page at OCR resolution, lazy-load tesseract.js. */
async function runOcr(): Promise<void> {
  const tab = activeTab;
  if (!tab) { toast(t().needDoc, "error"); return; }
  const btn = $("btn-ocr") as HTMLButtonElement;
  const progress = $("ocr-progress");
  btn.disabled = true;
  progress.hidden = false;
  progress.textContent = t().ocrRunning;
  try {
    const { ocrCanvas, ocrScaleFor } = await import("./ocr");
    const page = await tab.pdf.getPage(tab.page);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: ocrScaleFor(base.width) });
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    const result = await ocrCanvas(canvas, "eng+fas", (p) => {
      progress.textContent = `${t().ocrRunning} ${p.status} ${Math.round(p.progress * 100)}%`;
    });
    tab.ocrTexts.set(tab.page, result.text);
    $("ocr-output").hidden = false;
    $("ocr-text").textContent = result.text || t().noResults;
    $("ocr-meta").textContent = `${t().page} ${tab.page} · ${t().ocrConfidence} ${result.confidence}%`;
    toast(t().ocrDone, "success");
  } catch (err) {
    console.error(err);
    toast(t().ocrFailed, "error");
  } finally {
    btn.disabled = false;
    progress.hidden = true;
  }
}

function renderRecent(): void {
  const wrap = $("recent-list");
  if (!library.length) {
    wrap.innerHTML = `<p class="empty-note">${t().noRecent}</p>`;
    return;
  }
  wrap.innerHTML = "";
  const dateFmt = new Intl.DateTimeFormat(settings.lang === "fa" ? "fa-IR" : "en-GB",
    { month: "short", day: "numeric" });
  for (const doc of library) {
    const pct = progressPct(doc);
    const item = document.createElement("div");
    item.className = "recent-item";
    item.tabIndex = 0;
    item.setAttribute("role", "button");
    const isOpen = tabs.some((tb) => tb.docId === doc.docId);
    item.innerHTML =
      `<div class="name">${escapeHtml(doc.name)}</div>` +
      `<div class="meta">${pct}% ${t().progress} · ${t().page} ${doc.lastPage}/${doc.numPages} · ` +
      `${t().lastOpened} ${dateFmt.format(new Date(doc.lastOpened))}</div>` +
      `<div class="progress-bar"><div style="width:${pct}%"></div></div>`;
    const activate = () => {
      const open = tabs.find((tb) => tb.docId === doc.docId);
      if (open) void switchTab(open);
      else toast(t().reopenHint);
    };
    item.title = isOpen ? doc.name : t().reopenHint;
    item.addEventListener("click", activate);
    item.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); activate(); }
    });
    wrap.append(item);
  }
}

async function runNotesSearch(query: string): Promise<void> {
  const list = $("notes-results");
  list.innerHTML = "";
  if (query.trim().length < 2) return;
  const docs = [];
  for (const entry of library) {
    const open = tabs.find((tb) => tb.docId === entry.docId);
    const state = open ? open.state : await loadDocState(entry.docId);
    docs.push({ docId: entry.docId, name: entry.name,
      notes: state.notes, highlights: state.highlights });
  }
  const hits = searchNotes(docs, query);
  if (!hits.length) {
    list.innerHTML = `<li class="muted">${t().noNoteHits}</li>`;
    return;
  }
  for (const hit of hits) {
    const li = document.createElement("li");
    li.innerHTML =
      `<span class="pg">${hit.kind === "note" ? "📝" : "🖍"} ${escapeHtml(hit.docName)} · ${t().page} ${hit.page}</span><br>` +
      escapeHtml(hit.snippet);
    li.addEventListener("click", () => {
      const open = tabs.find((tb) => tb.docId === hit.docId);
      if (open) { void switchTab(open).then(() => goToPage(hit.page)); }
      else toast(t().reopenHint);
    });
    list.append(li);
  }
}

function initStudy(): void {
  $("btn-summarize-page").addEventListener("click", () => void showSummary("page"));
  $("btn-summarize-sel").addEventListener("click", () => void showSummary("selection"));
  $("btn-concepts").addEventListener("click", () => void showConcepts());
  $("btn-cards-sel").addEventListener("click", () => {
    if (!activeTab) { toast(t().needDoc, "error"); return; }
    const text = lastSelectionText || window.getSelection()?.toString().trim() || "";
    if (!text) { toast(t().noSelection, "error"); return; }
    addCards([{ text, source: activeTab.name, page: activeTab.page }]);
  });
  $("btn-cards-hl").addEventListener("click", () => {
    if (!activeTab) { toast(t().needDoc, "error"); return; }
    const inputs = activeTab.state.highlights
      .filter((h) => h.text.trim())
      .map((h) => ({ text: h.text, source: activeTab!.name, page: h.page }));
    if (!inputs.length) { toast(t().noHighlightsCards, "error"); return; }
    addCards(inputs);
  });
  $("btn-ocr").addEventListener("click", () => void runOcr());
  $("btn-ocr-copy").addEventListener("click", () => {
    const text = $("ocr-text").textContent ?? "";
    void navigator.clipboard?.writeText(text).then(
      () => toast(t().copyText + " ✓", "success"),
      () => toast(t().ocrFailed, "error"));
  });
  ($("ocr-search") as HTMLInputElement).addEventListener("input", (e) => {
    const q = (e.target as HTMLInputElement).value.trim().toLowerCase();
    const text = ($("ocr-text").textContent ?? "").toLowerCase();
    if (q.length < 2) { $("ocr-search-status").textContent = ""; return; }
    const count = text.split(q).length - 1;
    $("ocr-search-status").textContent = `${count} ${t().ocrMatches}`;
  });
  $("btn-review").addEventListener("click", startReview);
  $("btn-flip").addEventListener("click", flipCard);
  $("flashcard").addEventListener("click", flipCard);
  $("flashcard").addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); flipCard(); }
  });
  $("btn-know").addEventListener("click", () => gradeCard(true));
  $("btn-dontknow").addEventListener("click", () => gradeCard(false));
  $("btn-cards-md").addEventListener("click", () => {
    if (!flashcards.length) { toast(t().noCards, "error"); return; }
    downloadText("flashcards.md", flashcardsToMarkdown(flashcards), "text/markdown;charset=utf-8");
  });
  $("btn-cards-anki").addEventListener("click", () => {
    if (!flashcards.length) { toast(t().noCards, "error"); return; }
    downloadText("flashcards-anki.tsv", flashcardsToAnkiTsv(flashcards), "text/tab-separated-values;charset=utf-8");
  });
  let notesDebounce: number | undefined;
  ($("notes-search") as HTMLInputElement).addEventListener("input", (e) => {
    window.clearTimeout(notesDebounce);
    const q = (e.target as HTMLInputElement).value;
    notesDebounce = window.setTimeout(() => void runNotesSearch(q), 300);
  });
}

/* ---------------- wiring ---------------- */

function switchSideTab(name: string): void {
  document.querySelectorAll(".side-tab").forEach((el) =>
    el.classList.toggle("active", (el as HTMLElement).dataset.tab === name));
  document.querySelectorAll(".side-panel").forEach((el) =>
    el.classList.toggle("active", el.id === `tab-${name}`));
}

async function init(): Promise<void> {
  settings = await loadSettings();
  focusLeft = settings.focusMinutes * 60;
  applySettings();
  drawFocus();
  scheduleBreak();
  window.setInterval(updateBreakHint, 30_000);
  renderToc();
  refreshSidebarLists();
  initBrush();
  initStudy();
  library = await loadLibrary();
  renderRecent();
  try {
    const rawCards = await kvGet(CARDS_KEY);
    if (rawCards) {
      const parsed = JSON.parse(rawCards);
      if (Array.isArray(parsed)) flashcards = parsed;
    }
  } catch { /* corrupted cards -> start empty */ }
  renderCards();
  stats.isStudying = () =>
    !!activeTab && document.visibilityState === "visible" && !onBreak;
  stats.activeDocName = () => activeTab?.name ?? "";
  stats.onChange = renderStats;
  void stats.init();
  // Ambient sound was left on last time: browsers require a user gesture
  // before audio, so start it on the first interaction.
  if (settings.ambient !== "off") {
    const resume = () => { void ambient.play(settings.ambient, settings.ambientVolume); };
    window.addEventListener("pointerdown", resume, { once: true });
    window.addEventListener("keydown", resume, { once: true });
  }
  document.addEventListener("fullscreenchange", () => {
    if (!document.fullscreenElement) {
      document.body.classList.remove("distraction-free");
      if (activeTab?.fitWidth) void renderPage();
    }
  });

  const fileInput = $("file-input") as HTMLInputElement;
  $("btn-open").addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", () => {
    if (fileInput.files?.length) void openFiles(fileInput.files);
    fileInput.value = "";
  });

  let dragDepth = 0;
  window.addEventListener("dragenter", (e) => { e.preventDefault(); dragDepth++; $("drop-veil").hidden = false; });
  window.addEventListener("dragleave", () => { if (--dragDepth <= 0) $("drop-veil").hidden = true; });
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("drop", (e) => {
    e.preventDefault(); dragDepth = 0; $("drop-veil").hidden = true;
    if (e.dataTransfer?.files?.length) void openFiles(e.dataTransfer.files);
  });

  $("btn-prev").addEventListener("click", () => goToPage(currentPage() - 1));
  $("btn-next").addEventListener("click", () => goToPage(currentPage() + 1));
  ($("page-input") as HTMLInputElement).addEventListener("change", (e) =>
    goToPage(Number((e.target as HTMLInputElement).value) || 1));
  $("btn-zoom-in").addEventListener("click", () => {
    if (!activeTab) return;
    activeTab.fitWidth = false;
    activeTab.scale = Math.min(4, activeTab.scale * 1.2);
    void renderPage();
  });
  $("btn-zoom-out").addEventListener("click", () => {
    if (!activeTab) return;
    activeTab.fitWidth = false;
    activeTab.scale = Math.max(0.25, activeTab.scale / 1.2);
    void renderPage();
  });
  $("btn-fit").addEventListener("click", () => {
    if (!activeTab) return;
    activeTab.fitWidth = true;
    void renderPage();
  });
  $("btn-bookmark").addEventListener("click", () => {
    const state = docState();
    if (!state) return;
    const i = state.bookmarks.indexOf(currentPage());
    if (i >= 0) state.bookmarks.splice(i, 1); else state.bookmarks.push(currentPage());
    persistDoc(); refreshSidebarLists(); void renderPage();
  });
  $("btn-print").addEventListener("click", printCurrentPage);
  document.querySelectorAll<HTMLButtonElement>(".marker-toggle").forEach((btn) =>
    btn.addEventListener("click", () => toggleMarker(btn.dataset.kind as MarkerKind)));

  let searchDebounce: number | undefined;
  ($("search-input") as HTMLInputElement).addEventListener("input", (e) => {
    window.clearTimeout(searchDebounce);
    const q = (e.target as HTMLInputElement).value;
    searchDebounce = window.setTimeout(() => void searchPdf(q), 350);
  });

  ($("theme-select") as HTMLSelectElement).addEventListener("change", (e) => {
    settings.theme = (e.target as HTMLSelectElement).value;
    applySettings(); persistSettings();
  });
  $("btn-lang").addEventListener("click", () => {
    settings.lang = (settings.lang === "fa" ? "en" : "fa") as Lang;
    applySettings(); persistSettings();
    renderTabBar(); renderToc(); refreshSidebarLists(); drawFocus(); updateBreakHint(); renderStats(); renderCards(); renderRecent();
    if (pdf()) void renderPage();
  });
  $("btn-settings").addEventListener("click", () => {
    const panel = $("settings");
    panel.hidden = !panel.hidden;
  });

  const adj = (id: string, apply: (v: string) => void) =>
    $(id).addEventListener("input", (e) => {
      apply((e.target as HTMLInputElement).value);
      applyPageFilter(); persistSettings();
    });
  adj("adj-brightness", (v) => (settings.brightness = Number(v)));
  adj("adj-warmth", (v) => (settings.warmth = Number(v)));
  adj("adj-contrast", (v) => (settings.contrast = Number(v)));
  $("adj-gray").addEventListener("change", (e) => {
    settings.grayscale = (e.target as HTMLInputElement).checked;
    applyPageFilter(); persistSettings();
  });
  $("break-interval").addEventListener("change", (e) => {
    settings.breakIntervalMin = Math.max(0.05, Number((e.target as HTMLInputElement).value) || 20);
    persistSettings(); scheduleBreak();
  });
  $("break-duration").addEventListener("change", (e) => {
    settings.breakDurationSec = Math.max(5, Number((e.target as HTMLInputElement).value) || 20);
    persistSettings();
  });

  const colorAdj = (id: string, apply: (v: string) => void) =>
    $(id).addEventListener("input", (e) => {
      apply((e.target as HTMLInputElement).value);
      if (settings.theme !== "custom") settings.theme = "custom";
      applySettings(); persistSettings();
    });
  colorAdj("custom-bg", (v) => (settings.customBg = v));
  colorAdj("custom-text", (v) => (settings.customText = v));
  colorAdj("custom-accent", (v) => (settings.customAccent = v));
  $("custom-contrast").addEventListener("input", (e) => {
    settings.customContrast = Number((e.target as HTMLInputElement).value);
    if (settings.theme !== "custom") settings.theme = "custom";
    applySettings(); persistSettings();
  });
  $("reading-width").addEventListener("input", (e) => {
    settings.readingWidth = Number((e.target as HTMLInputElement).value);
    persistSettings();
    if (activeTab?.fitWidth) void renderPage();
  });
  ($("ambient-kind") as HTMLSelectElement).addEventListener("change", (e) => {
    void setAmbient((e.target as HTMLSelectElement).value as AmbientKind);
  });
  $("ambient-volume").addEventListener("input", (e) => {
    settings.ambientVolume = Number((e.target as HTMLInputElement).value) / 100;
    persistSettings();
    ambient.setVolume(settings.ambientVolume);
  });
  $("btn-export-md").addEventListener("click", () => {
    if (activeTab) exportMarkdown(activeTab.name, activeTab.state);
  });
  $("btn-export-pdf").addEventListener("click", () => {
    if (!activeTab) return;
    void exportAnnotatedPdf(activeTab.name, activeTab.bytes, activeTab.state)
      .catch((err) => { console.error(err); toast(t().openError, "error"); });
  });
  $("btn-fullscreen").addEventListener("click", () => void toggleFullscreen());
  $("btn-stats").addEventListener("click", () => {
    $("settings").hidden = false;
    renderStats();
    $("stats-panel").scrollIntoView({ behavior: "smooth", block: "start" });
  });
  $("btn-help").addEventListener("click", () => toggleHelp());
  $("btn-close-help").addEventListener("click", () => toggleHelp(false));
  $("shortcuts-overlay").addEventListener("click", (e) => {
    if (e.target === $("shortcuts-overlay")) toggleHelp(false);
  });

  $("focus-toggle").addEventListener("click", toggleFocus);
  $("focus-reset").addEventListener("click", () => {
    window.clearInterval(focusTimer); focusTimer = undefined;
    focusLeft = settings.focusMinutes * 60; drawFocus();
  });
  ($("focus-minutes") as HTMLSelectElement).addEventListener("change", (e) => {
    settings.focusMinutes = Number((e.target as HTMLSelectElement).value);
    persistSettings();
    if (!focusTimer) { focusLeft = settings.focusMinutes * 60; drawFocus(); }
  });

  document.querySelectorAll(".side-tab").forEach((el) =>
    el.addEventListener("click", () => switchSideTab((el as HTMLElement).dataset.tab!)));

  ($("page-note") as HTMLTextAreaElement).addEventListener("input", (e) => {
    const state = docState();
    if (!state) return;
    state.notes[String(currentPage())] = (e.target as HTMLTextAreaElement).value;
    persistDoc();
  });

  document.addEventListener("mouseup", () => window.setTimeout(onSelectionEnd, 10));
  window.addEventListener("resize", () => {
    if (activeTab?.fitWidth) void renderPage();
  });
  window.addEventListener("afterprint", () => { $("print-area").innerHTML = ""; });

  window.addEventListener("keydown", (e) => {
    const target = e.target as HTMLElement;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "p" && activeTab) {
      e.preventDefault();
      printCurrentPage();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "o") {
      e.preventDefault();
      fileInput.click();
      return;
    }
    if (e.key === "F11") { e.preventDefault(); void toggleFullscreen(); return; }
    if (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT") return;
    if (e.key === "?") { toggleHelp(); return; }
    if (e.key === "Escape") {
      if (!$("shortcuts-overlay").hidden) toggleHelp(false);
      else if (annotateMode) setAnnotateMode(false);
      return;
    }
    if (e.key === "+" || e.key === "=") $("btn-zoom-in").click();
    if (e.key === "-") $("btn-zoom-out").click();
    if (e.key === "0") $("btn-fit").click();
    if (e.key.toLowerCase() === "b") $("btn-bookmark").click();
    if (e.key.toLowerCase() === "a") setAnnotateMode(!annotateMode);
    if (e.key.toLowerCase() === "f") void toggleFullscreen();
    if (e.key === "ArrowRight") goToPage(currentPage() + (settings.lang === "fa" ? -1 : 1));
    if (e.key === "ArrowLeft") goToPage(currentPage() + (settings.lang === "fa" ? 1 : -1));
    if (e.key === "PageDown") goToPage(currentPage() + 1);
    if (e.key === "PageUp") goToPage(currentPage() - 1);
  });
}

void init();
