/**
 * Continuous-scroll PDF surface.
 *
 * Pages are laid out as lightweight slots; only pages near the viewport get a
 * canvas and a text layer, so a 900-page book opens as fast as a 9-page paper
 * and memory stays bounded. Annotations are drawn on separate layers and are
 * stored page-relative (0..1), so they survive any zoom level.
 */

import { planSearch, searchText } from "../core/textfold";
import type { SearchPlan } from "../core/textfold";
import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import "pdfjs-dist/web/pdf_viewer.css";
import type { PDFDocumentProxy, PageViewport, RenderTask } from "pdfjs-dist";
import type { Rect, Settings, Stroke } from "../core/types";
import { marksFor, state } from "../core/store";
import { clamp, uid } from "../core/utils";
import { mergeRects, planCanvas } from "../core/geometry";
import { pendingNav, scrollPageAction } from "../core/navigation";
import type { PendingNav } from "../core/navigation";
import type { CanvasPlan } from "../core/geometry";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

/** The part of a selection that lies on one page. */
export interface SelectionPart { page: number; rects: Rect[]; text: string }

export interface SelectionInfo {
  text: string;
  /** First part, kept for callers that only care about one page. */
  rects: Rect[];
  page: number;
  /** One entry per page the selection touches, in reading order. */
  parts: SelectionPart[];
  anchor: { left: number; top: number; width: number };
}

export interface ViewerHooks {
  onPage(page: number): void;
  onSelection(selection: SelectionInfo | null): void;
  onCreateStroke(stroke: Stroke): void;
  onEraseStroke(id: string): void;
  /** A pen/eraser gesture finished (pointer released). */
  onInkGestureEnd?(): void;
  onScaleChange?(scale: number, mode: "width" | "page" | "custom"): void;
}


interface Slot {
  index: number;
  wrap: HTMLDivElement;
  placeholder: HTMLDivElement;
  hl: HTMLDivElement;
  canvas: HTMLCanvasElement | null;
  ink: HTMLCanvasElement | null;
  text: HTMLDivElement | null;
  /** CSS size at the current zoom. */
  width: number;
  height: number;
  /** Displayed page size at scale 1 (rotation aware). */
  size: { w: number; h: number };
  sizeKnown: boolean;
  /** Scale the pixels in `canvas` were rendered at (0 = nothing rendered). */
  renderedScale: number;
  /** Pixel plan of the canvas currently in `canvas` (null when empty). */
  plan: CanvasPlan | null;
  rendered: boolean;
  textRendered: boolean;
  /** Bumped whenever pending work for this slot becomes obsolete. */
  gen: number;
  task: RenderTask | null;
  textLayer: { cancel(): void } | null;
  busy: boolean;
  failures: number;
}

const PAD = 24;
/** Concurrent page renders. PDF.js shares one worker, so more only adds latency. */
const MAX_CONCURRENT = 2;
/** Pages within this many viewport heights of the view are rendered / kept. */
const RENDER_AHEAD = 1;
const KEEP_BEHIND = 2.5;
/** Hard ceiling for simultaneously held page canvases. */
const MAX_LIVE_CANVASES = 14;
const SIZE_BATCH = 32;

export class Viewer {
  private host: HTMLElement;
  private pagesEl: HTMLElement;
  private hooks: ViewerHooks;
  private pdf: PDFDocumentProxy | null = null;
  private slots: Slot[] = [];
  private baseWidth = 612;
  private baseHeight = 792;
  private scale = 1;
  /** Horizontal space taken by an overlay (settings drawer) on the inline-end side. */
  private inset = 0;
  private mode: "width" | "page" | "custom" = "width";
  private current = 1;
  private docId = "";
  private tool: "none" | "pen" | "highlighter" | "eraser" = "none";
  /** Mirrors the toolbar brush; main.ts keeps it in sync through setBrush(). */
  private brush = { color: state.brushColor, width: state.brushWidth, opacity: state.brushOpacity };
  private liveStroke: Stroke | null = null;
  private livePoints: { x: number; y: number }[] = [];
  private drawing = false;
  private plan: SearchPlan = { needles: [], compact: false };
  private textCache = new Map<number, string>();
  private searchGen = 0;
  private readingWidth = 100;
  /** Incremented on every load/destroy; async work compares it to detect staleness. */
  private loadGen = 0;
  /** Destination of an in-flight programmatic scroll; scroll tracking must not revert it. */
  private navHold: PendingNav | null = null;
  private active = 0;
  private pumpFrame = 0;
  private resizeTimer: number | undefined;
  private dprQuery: MediaQueryList | null = null;

  constructor(host: HTMLElement, pagesEl: HTMLElement, hooks: ViewerHooks) {
    this.host = host;
    this.pagesEl = pagesEl;
    this.hooks = hooks;
    this.host.addEventListener("scroll", () => this.onScroll(), { passive: true });
    // The user grabbing the scroll cancels a programmatic navigation hold.
    this.host.addEventListener("wheel", () => { this.navHold = null; }, { passive: true });
    this.host.addEventListener("touchstart", () => { this.navHold = null; }, { passive: true });
    document.addEventListener("selectionchange", () => this.queueSelection());
    window.addEventListener("resize", () => {
      window.clearTimeout(this.resizeTimer);
      this.resizeTimer = window.setTimeout(() => {
        if (this.pdf) this.applyLayout();
      }, 90);
    });
    this.watchPixelRatio();
  }

  /** Moving the window to another monitor changes devicePixelRatio: re-render sharp. */
  private watchPixelRatio(): void {
    this.dprQuery?.removeEventListener("change", this.onDprChange);
    this.dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    this.dprQuery.addEventListener("change", this.onDprChange);
  }

  private onDprChange = (): void => {
    this.watchPixelRatio();
    for (const slot of this.slots) slot.renderedScale = 0;
    this.requestRender();
  };

  get isOpen(): boolean { return this.pdf !== null; }
  get pdfDocument(): PDFDocumentProxy | null { return this.pdf; }

  /** True while renders are running or still queued (used by tests and the busy cursor). */
  isBusy(): boolean {
    if (!this.pdf) return false;
    return this.active > 0 || this.pumpFrame !== 0 || this.pending().length > 0;
  }

  /** Diagnostics for tests: how many page canvases are alive and the scale they carry. */
  stats(): { live: number; scale: number; active: number; pages: number } {
    return {
      live: this.slots.filter((s) => s.canvas).length,
      scale: this.scale,
      active: this.active,
      pages: this.slots.length,
    };
  }

  setDocId(docId: string): void {
    this.docId = docId;
  }

  /** Render one page into a fresh canvas (OCR, printing, export preview). */
  async renderPageCanvas(page: number, scale: number): Promise<HTMLCanvasElement | null> {
    if (!this.pdf) return null;
    const pdfPage = await this.pdf.getPage(page);
    const viewport = pdfPage.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await pdfPage.render({ canvasContext: ctx, viewport }).promise;
    return canvas;
  }

  /** Canvas + ink + highlight layers of a page, composited for printing. */
  async composePage(page: number, scale = 2): Promise<HTMLCanvasElement | null> {
    const base = await this.renderPageCanvas(page, scale);
    if (!base) return null;
    const ctx = base.getContext("2d");
    if (!ctx) return null;
    const { highlights, strokes } = marksFor(page);
    ctx.save();
    ctx.globalCompositeOperation = "multiply";
    ctx.globalAlpha = 0.42;
    for (const highlight of highlights) {
      ctx.fillStyle = highlight.color;
      for (const rect of highlight.rects) {
        ctx.fillRect(rect.x * base.width, rect.y * base.height, rect.w * base.width, rect.h * base.height);
      }
    }
    ctx.restore();
    for (const stroke of strokes) {
      const slot = { width: base.width, height: base.height } as Slot;
      this.drawStroke(ctx, slot, stroke);
    }
    return base;
  }
  get numPages(): number { return this.slots.length; }
  get page(): number { return this.current; }
  get scaleValue(): number { return this.scale; }


  /* ---------------- loading ---------------- */

  async load(bytes: ArrayBuffer, docId: string, initialPage = 1): Promise<{ numPages: number; toc: TocNodeLike[] }> {
    await this.destroy();
    const gen = ++this.loadGen;
    this.docId = docId;
    this.textCache.clear();
    this.searchGen += 1;
    this.pagesEl.innerHTML = "";
    this.slots = [];
    const doc = await pdfjs.getDocument({
      data: bytes.slice(0),
      cMapUrl: "/pdfjs/cmaps/",
      cMapPacked: true,
      standardFontDataUrl: "/pdfjs/standard_fonts/",
      isEvalSupported: false,
    }).promise;
    if (gen !== this.loadGen) {
      void doc.destroy().catch(() => {});
      throw new Error("Document load was superseded");
    }
    this.pdf = doc;

    const first = await doc.getPage(1);
    const base = first.getViewport({ scale: 1 });
    this.baseWidth = base.width;
    this.baseHeight = base.height;
    this.scale = this.computeScale();

    for (let i = 1; i <= doc.numPages; i += 1) {
      const slot = this.createSlot(i);
      slot.size = { w: base.width, h: base.height };
      slot.sizeKnown = i === 1;
      this.slots.push(slot);
      this.pagesEl.append(slot.wrap);
    }
    this.applyLayout();
    this.goToPage(initialPage, false);
    void this.learnPageSizes(gen);
    return { numPages: doc.numPages, toc: [] };
  }

  /**
   * Reads every page's real size in the background. Until then a page uses the
   * first page's size; mixed-size and rotated documents settle within a moment
   * and the reading position is held steady while they do.
   */
  private async learnPageSizes(gen: number): Promise<void> {
    const doc = this.pdf;
    if (!doc) return;
    for (let start = 2; start <= doc.numPages; start += SIZE_BATCH) {
      if (gen !== this.loadGen) return;
      const end = Math.min(doc.numPages, start + SIZE_BATCH - 1);
      let changed = false;
      await Promise.all(
        Array.from({ length: end - start + 1 }, (_, k) => start + k).map(async (n) => {
          try {
            const page = await doc.getPage(n);
            const vp = page.getViewport({ scale: 1 });
            const slot = this.slots[n - 1];
            if (!slot) return;
            if (Math.abs(slot.size.w - vp.width) > 0.5 || Math.abs(slot.size.h - vp.height) > 0.5) changed = true;
            slot.size = { w: vp.width, h: vp.height };
            slot.sizeKnown = true;
          } catch {
            /* a damaged page keeps the default size and shows an error marker when rendered */
          }
        }),
      );
      if (gen !== this.loadGen) return;
      if (changed) this.applyLayout();
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    }
  }

  private createSlot(index: number): Slot {
    const wrap = document.createElement("div");
    wrap.className = "page";
    wrap.dataset.page = String(index);
    wrap.setAttribute("aria-label", `Page ${index}`);

    const placeholder = document.createElement("div");
    placeholder.className = "page__ph";
    placeholder.textContent = String(index);

    const hl = document.createElement("div");
    hl.className = "page__hl";

    wrap.append(placeholder, hl);
    const slot: Slot = {
      index, wrap, placeholder, hl,
      canvas: null, ink: null, text: null,
      width: 0, height: 0,
      size: { w: this.baseWidth, h: this.baseHeight }, sizeKnown: false,
      renderedScale: 0, plan: null, rendered: false, textRendered: false,
      gen: 0, task: null, textLayer: null, busy: false, failures: 0,
    };
    placeholder.addEventListener("click", () => {
      if (slot.failures > 0) {
        slot.failures = 0;
        placeholder.classList.remove("page__ph--error");
        placeholder.textContent = String(slot.index);
        this.requestRender();
      }
    });
    return slot;
  }

  private computeScale(): number {
    const width = Math.max(320, this.host.clientWidth - PAD * 2 - this.inset);
    const target = width * (this.readingWidth / 100);
    if (this.mode === "page") {
      const height = Math.max(320, this.host.clientHeight - PAD * 2 - 60);
      return clamp(Math.min(target / this.baseWidth, height / this.baseHeight), 0.15, 6);
    }
    return clamp(target / this.baseWidth, 0.15, 6);
  }

  /** Where the reader is, as (page, fraction of that page already scrolled past). */
  private captureAnchor(): { page: number; frac: number } {
    // Derive the page from the live scroll offset, not from `current`, which
    // lags behind until the next scroll event is processed (rapid zooming).
    const top = this.host.scrollTop;
    const [first] = this.slotRange(top, top);
    const slot = this.slots[first];
    if (!slot || !slot.height) return { page: this.current, frac: 0 };
    return { page: slot.index, frac: (top - slot.wrap.offsetTop) / slot.height };
  }

  private restoreAnchor(anchor: { page: number; frac: number }): void {
    const slot = this.slots[anchor.page - 1];
    if (!slot) return;
    this.host.scrollTo({ top: Math.max(0, slot.wrap.offsetTop + anchor.frac * slot.height), behavior: "instant" });
  }

  /**
   * Recompute every slot's size for the current zoom and page sizes. Rendering
   * already in flight for the old scale is cancelled; existing canvases stay on
   * screen (stretched) until a fresh render replaces them, so zooming never
   * flashes blank pages.
   */
  private applyLayout(keepAnchor = true): void {
    const anchor = keepAnchor ? this.captureAnchor() : null;
    if (this.mode !== "custom" || !this.scale) this.scale = this.computeScale();
    this.hooks.onScaleChange?.(this.scale, this.mode);
    this.pagesEl.style.setProperty("--scale-factor", String(this.scale));
    for (const slot of this.slots) {
      slot.width = Math.round(slot.size.w * this.scale);
      slot.height = Math.round(slot.size.h * this.scale);
      slot.wrap.style.width = `${slot.width}px`;
      slot.wrap.style.height = `${slot.height}px`;
      slot.wrap.style.setProperty("--scale-factor", String(this.scale));
      if (slot.canvas) {
        // Keep the canvas at the size its pixels were planned for, so one
        // canvas pixel stays one screen pixel (see planCanvas).
        const cssW = slot.plan?.exact ? slot.plan.cssW : slot.width;
        const cssH = slot.plan?.exact ? slot.plan.cssH : slot.height;
        slot.canvas.style.width = `${cssW}px`;
        slot.canvas.style.height = `${cssH}px`;
      }
      if (slot.task && slot.renderedScale !== this.scale) {
        slot.gen += 1;
        slot.task.cancel();
      }
      if (slot.ink) {
        slot.ink.style.width = `${slot.width}px`;
        slot.ink.style.height = `${slot.height}px`;
      }
    }
    if (anchor) this.restoreAnchor(anchor);
    this.requestRender();
  }

  /* ---------------- render scheduling ---------------- */

  private requestRender(): void {
    if (this.pumpFrame || !this.pdf) return;
    this.pumpFrame = window.requestAnimationFrame(() => {
      this.pumpFrame = 0;
      this.pump();
    });
  }

  /** Index range of slots intersecting [top, bottom] (binary search on layout offsets). */
  private slotRange(top: number, bottom: number): [number, number] {
    const slots = this.slots;
    if (!slots.length) return [0, -1];
    let lo = 0;
    let hi = slots.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const s = slots[mid];
      if (s.wrap.offsetTop + s.height < top) lo = mid + 1;
      else hi = mid;
    }
    const first = lo;
    let last = first;
    while (last + 1 < slots.length && slots[last + 1].wrap.offsetTop <= bottom) last += 1;
    return [first, last];
  }

  private needsRender(slot: Slot): boolean {
    return !slot.busy && slot.failures < 3 && !(slot.canvas && slot.renderedScale === this.scale);
  }

  /** Slots that should be rendered now, nearest to the viewport centre first. */
  private pending(): Slot[] {
    if (!this.slots.length) return [];
    const h = this.host.clientHeight;
    const top = this.host.scrollTop - h * RENDER_AHEAD;
    const bottom = this.host.scrollTop + h * (1 + RENDER_AHEAD);
    const [a, b] = this.slotRange(top, bottom);
    const centre = this.host.scrollTop + h / 2;
    const out: Slot[] = [];
    for (let i = a; i <= b; i += 1) if (this.needsRender(this.slots[i])) out.push(this.slots[i]);
    out.sort((x, y) =>
      Math.abs(x.wrap.offsetTop + x.height / 2 - centre) - Math.abs(y.wrap.offsetTop + y.height / 2 - centre));
    return out;
  }

  private pump(): void {
    if (!this.pdf) return;
    const h = this.host.clientHeight;
    // 1. release what is far away (hysteresis: keep a few screens behind/ahead)
    const [ka, kb] = this.slotRange(this.host.scrollTop - h * KEEP_BEHIND, this.host.scrollTop + h * (1 + KEEP_BEHIND));
    for (let i = 0; i < this.slots.length; i += 1) {
      const slot = this.slots[i];
      if ((i < ka || i > kb) && (slot.canvas || slot.text || slot.task || slot.ink)) this.releaseSlot(slot);
    }
    // 2. enforce the live-canvas ceiling, furthest from the centre first
    const live = this.slots.filter((s) => s.canvas);
    if (live.length > MAX_LIVE_CANVASES) {
      const centre = this.host.scrollTop + h / 2;
      live.sort((x, y) =>
        Math.abs(y.wrap.offsetTop - centre) - Math.abs(x.wrap.offsetTop - centre));
      for (const slot of live.slice(0, live.length - MAX_LIVE_CANVASES)) this.releaseSlot(slot);
    }
    // 3. start renders for the nearest pages, up to the concurrency limit
    for (const slot of this.pending()) {
      if (this.active >= MAX_CONCURRENT) break;
      void this.renderSlot(slot);
    }
  }

  /* ---------------- rendering ---------------- */

  private async renderSlot(slot: Slot): Promise<void> {
    const doc = this.pdf;
    if (!doc || slot.busy) return;
    slot.busy = true;
    this.active += 1;
    const gen = slot.gen;
    const load = this.loadGen;
    const scale = this.scale;
    const stale = (): boolean => load !== this.loadGen || gen !== slot.gen || scale !== this.scale || this.pdf !== doc;
    let fresh: HTMLCanvasElement | null = null;
    try {
      const page = await doc.getPage(slot.index);
      if (stale()) return;
      const viewport = page.getViewport({ scale });
      const width = Math.round(viewport.width);
      const height = Math.round(viewport.height);
      const pageSize = page.getViewport({ scale: 1 });
      if (!slot.sizeKnown || Math.abs(slot.size.w - pageSize.width) > 0.5 || Math.abs(slot.size.h - pageSize.height) > 0.5) {
        slot.size = { w: pageSize.width, h: pageSize.height };
        slot.sizeKnown = true;
        this.applyLayout();
        return; // layout changed the scale basis for this slot: the pump re-queues it
      }
      const plan = planCanvas(width, height, window.devicePixelRatio || 1);
      fresh = document.createElement("canvas");
      fresh.className = "page__canvas";
      fresh.width = plan.pixelW;
      fresh.height = plan.pixelH;
      fresh.style.width = `${plan.exact ? plan.cssW : slot.width}px`;
      fresh.style.height = `${plan.exact ? plan.cssH : slot.height}px`;
      const ctx = fresh.getContext("2d", { alpha: false });
      if (!ctx) throw new Error("2D canvas unavailable");
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, fresh.width, fresh.height);
      const task = page.render({ canvasContext: ctx, viewport, transform: [plan.sx, 0, 0, plan.sy, 0, 0] });
      slot.task = task;
      await task.promise;
      if (stale()) return;

      // Swap in the new bitmap only now, so the page never goes blank while re-rendering.
      const old = slot.canvas;
      slot.wrap.insertBefore(fresh, old ?? slot.placeholder);
      if (old) {
        old.remove();
        old.width = 0;
        old.height = 0;
      }
      slot.canvas = fresh;
      slot.plan = plan;
      slot.renderedScale = scale;
      slot.rendered = true;
      slot.failures = 0;
      fresh = null;
      slot.placeholder.style.display = "none";
      await this.renderText(slot, page, viewport, stale);
      if (!stale()) this.paintMarks(slot);
    } catch (error) {
      if ((error as { name?: string })?.name === "RenderingCancelledException") return;
      slot.failures += 1;
      console.warn(`page ${slot.index} failed to render`, error);
      if (slot.failures >= 3 && !slot.canvas) {
        slot.placeholder.style.display = "";
        slot.placeholder.classList.add("page__ph--error");
        slot.placeholder.textContent = `⚠ ${slot.index}`;
        slot.placeholder.title = "This page could not be rendered. Click to retry.";
      }
    } finally {
      if (fresh) {
        fresh.width = 0;
        fresh.height = 0;
      }
      slot.task = null;
      slot.busy = false;
      this.active -= 1;
      this.requestRender();
    }
  }

  private async renderText(slot: Slot, page: Awaited<ReturnType<PDFDocumentProxy["getPage"]>>, viewport: PageViewport, stale: () => boolean): Promise<void> {
    slot.text?.remove();
    const container = document.createElement("div");
    container.className = "textLayer";
    container.style.setProperty("--scale-factor", String(this.scale));
    slot.text = container;
    slot.textRendered = false;
    slot.wrap.append(container);
    try {
      const layer = new pdfjs.TextLayer({
        textContentSource: page.streamTextContent(),
        container,
        viewport,
      });
      slot.textLayer = layer;
      await layer.render();
      if (stale()) return;
      slot.textRendered = true;
      if (this.plan.needles.length) this.markMatches(slot);
    } catch (error) {
      if ((error as { name?: string })?.name !== "AbortException") console.warn("text layer failed", error);
    } finally {
      slot.textLayer = null;
    }
  }

  private releaseSlot(slot: Slot): void {
    slot.gen += 1;
    slot.task?.cancel();
    slot.textLayer?.cancel();
    slot.task = null;
    slot.textLayer = null;
    if (slot.canvas) {
      slot.canvas.width = 0;
      slot.canvas.height = 0;
      slot.canvas.remove();
      slot.canvas = null;
      slot.plan = null;
    }
    if (slot.text) {
      slot.text.remove();
      slot.text = null;
    }
    if (slot.ink) {
      slot.ink.width = 0;
      slot.ink.height = 0;
      slot.ink.remove();
      slot.ink = null;
    }
    slot.hl.innerHTML = "";
    slot.renderedScale = 0;
    slot.rendered = false;
    slot.textRendered = false;
    slot.placeholder.style.display = "";
  }

  /* ---------------- marks ---------------- */

  private paintMarks(slot: Slot): void {
    const { highlights, strokes } = marksFor(slot.index);
    slot.hl.innerHTML = "";
    for (const highlight of highlights) {
      for (const rect of highlight.rects) {
        const mark = document.createElement("i");
        mark.style.left = `${rect.x * 100}%`;
        mark.style.top = `${rect.y * 100}%`;
        mark.style.width = `${rect.w * 100}%`;
        mark.style.height = `${rect.h * 100}%`;
        mark.style.background = highlight.color;
        slot.hl.append(mark);
      }
    }
    this.paintInk(slot, strokes);
  }

  private paintInk(slot: Slot, strokes: Stroke[]): void {
    const needsInk = strokes.length > 0 || this.tool !== "none";
    if (!needsInk) {
      slot.ink?.remove();
      slot.ink = null;
      return;
    }
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const ink = slot.ink ?? document.createElement("canvas");
    if (!slot.ink) {
      slot.ink = ink;
      ink.className = "page__ink";
      slot.wrap.append(ink);
      this.attachInkHandlers(slot, ink);
    }
    ink.width = Math.floor(slot.width * dpr);
    ink.height = Math.floor(slot.height * dpr);
    ink.style.width = `${slot.width}px`;
    ink.style.height = `${slot.height}px`;
    const ctx = ink.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, slot.width, slot.height);
    for (const stroke of strokes) this.drawStroke(ctx, slot, stroke);
    if (this.liveStroke && this.liveStroke.page === slot.index) {
      this.drawStroke(ctx, slot, this.liveStroke);
    }
  }

  private drawStroke(ctx: CanvasRenderingContext2D, slot: Slot, stroke: Stroke): void {
    if (!stroke.points.length) return;
    ctx.save();
    ctx.globalAlpha = stroke.opacity;
    ctx.globalCompositeOperation = stroke.tool === "highlighter" ? "multiply" : "source-over";
    ctx.strokeStyle = stroke.color;
    ctx.fillStyle = stroke.color;
    ctx.lineWidth = Math.max(0.6, stroke.width * slot.width);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const points = stroke.points;
    if (points.length === 1) {
      ctx.beginPath();
      ctx.arc(points[0].x * slot.width, points[0].y * slot.height, ctx.lineWidth / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(points[0].x * slot.width, points[0].y * slot.height);
      for (let i = 1; i < points.length; i += 1) {
        const prev = points[i - 1];
        const point = points[i];
        const midX = ((prev.x + point.x) / 2) * slot.width;
        const midY = ((prev.y + point.y) / 2) * slot.height;
        ctx.quadraticCurveTo(prev.x * slot.width, prev.y * slot.height, midX, midY);
      }
      const last = points[points.length - 1];
      ctx.lineTo(last.x * slot.width, last.y * slot.height);
      ctx.stroke();
    }
    ctx.restore();
  }

  refreshMarks(): void {
    for (const slot of this.slots) {
      if (slot.canvas) this.paintMarks(slot);
    }
  }

  /* ---------------- ink input ---------------- */

  setTool(tool: "none" | "pen" | "highlighter" | "eraser"): void {
    this.tool = tool;
    for (const slot of this.slots) {
      if (tool === "none") {
        slot.wrap.removeAttribute("data-tool");
        if (!marksFor(slot.index).strokes.length) {
          slot.ink?.remove();
          slot.ink = null;
        }
      } else {
        slot.wrap.dataset.tool = tool;
        if (slot.canvas) this.paintInk(slot, marksFor(slot.index).strokes);
      }
    }
  }

  setBrush(brush: { color?: string; width?: number; opacity?: number }): void {
    this.brush = { ...this.brush, ...brush };
  }

  private attachInkHandlers(slot: Slot, ink: HTMLCanvasElement): void {
    const point = (event: PointerEvent) => {
      const box = ink.getBoundingClientRect();
      return {
        x: clamp((event.clientX - box.left) / box.width, 0, 1),
        y: clamp((event.clientY - box.top) / box.height, 0, 1),
      };
    };

    ink.addEventListener("pointerdown", (event) => {
      if (this.tool === "none") return;
      event.preventDefault();
      ink.setPointerCapture(event.pointerId);
      const p = point(event);
      if (this.tool === "eraser") {
        this.eraseAt(slot, p);
        this.drawing = true;
        return;
      }
      this.drawing = true;
      this.livePoints = [p];
      this.liveStroke = {
        id: uid(),
        docId: this.docId,
        page: slot.index,
        tool: this.tool,
        color: this.brush.color,
        width: (this.tool === "highlighter" ? this.brush.width * 4 : this.brush.width) / Math.max(1, slot.width),
        opacity: this.tool === "highlighter" ? Math.min(this.brush.opacity, 0.45) : this.brush.opacity,
        points: this.livePoints.slice(),
        createdAt: Date.now(),
      };
      this.paintInk(slot, marksFor(slot.index).strokes);
    });

    ink.addEventListener("pointermove", (event) => {
      if (!this.drawing) return;
      const p = point(event);
      if (this.tool === "eraser") {
        this.eraseAt(slot, p);
        return;
      }
      const last = this.livePoints[this.livePoints.length - 1];
      if (!last) return;
      if (Math.hypot(p.x - last.x, p.y - last.y) < 0.0012) return;
      this.livePoints.push(p);
      if (this.liveStroke) this.liveStroke.points = this.livePoints.slice();
      this.paintInk(slot, marksFor(slot.index).strokes);
    });

    const finish = () => {
      if (!this.drawing) return;
      this.drawing = false;
      if (this.liveStroke && this.livePoints.length > 0) {
        const stroke = { ...this.liveStroke, points: this.livePoints.slice() };
        this.hooks.onCreateStroke(stroke);
      }
      this.hooks.onInkGestureEnd?.();
      this.liveStroke = null;
      this.livePoints = [];
      this.paintInk(slot, marksFor(slot.index).strokes);
    };
    ink.addEventListener("pointerup", finish);
    ink.addEventListener("pointercancel", finish);
    ink.addEventListener("pointerleave", finish);
  }

  private eraseAt(slot: Slot, p: { x: number; y: number }): void {
    const strokes = marksFor(slot.index).strokes;
    const radius = 16 / Math.max(1, slot.width);
    for (const stroke of strokes) {
      const hit = stroke.points.some((point) =>
        Math.hypot((point.x - p.x) * slot.width, (point.y - p.y) * slot.height) <
          16 + (stroke.width * slot.width) / 2);
      if (hit) {
        this.hooks.onEraseStroke(stroke.id);
        return;
      }
    }
    void radius;
  }

  /* ---------------- navigation ---------------- */

  goToPage(page: number, smooth = true): void {
    if (!this.slots.length) return;
    const target = this.slots[clamp(Math.round(page), 1, this.slots.length) - 1];
    if (!target) return;
    const behavior: ScrollBehavior = smooth && !document.body.dataset.reduceMotion ? "smooth" : "auto";
    const top = Math.max(0, target.wrap.offsetTop - 10);
    this.navHold = pendingNav(target.index, top, Date.now());
    this.host.scrollTo({ top, behavior });
    this.setCurrent(target.index);
  }

  /** Scroll so a specific page rect (0..1 within the page) is centred. */
  goToRect(page: number, rect: Rect): void {
    const slot = this.slots[page - 1];
    if (!slot) return;
    const top = Math.max(0, slot.wrap.offsetTop + rect.y * slot.height - this.host.clientHeight * 0.35);
    this.navHold = pendingNav(page, top, Date.now());
    this.host.scrollTo({ top, behavior: "smooth" });
    this.setCurrent(page);
  }

  private setCurrent(page: number): void {
    if (page === this.current) return;
    this.current = page;
    this.hooks.onPage(page);
  }

  private onScroll(): void {
    if (!this.slots.length) return;
    const action = scrollPageAction(this.navHold, this.host.scrollTop, Date.now());
    if (action === "clear") this.navHold = null;
    if (action !== "suppress") {
      const mid = this.host.scrollTop + this.host.clientHeight * 0.4;
      const [first] = this.slotRange(mid, mid);
      const candidate = this.slots[first]?.index ?? this.current;
      if (candidate !== this.current) this.setCurrent(candidate);
    }
    this.requestRender();
  }

  setZoomMode(mode: "width" | "page" | "custom", scale?: number): void {
    this.mode = mode;
    if (mode === "custom" && scale) this.scale = clamp(scale, 0.15, 6);
    this.applyLayout();
  }

  zoomBy(factor: number): void {
    this.mode = "custom";
    this.scale = clamp(this.scale * factor, 0.15, 6);
    this.applyLayout();
  }

  /** Reserve space for an overlay panel so fit-to-width still fits the visible area. */
  setInset(px: number): void {
    if (this.inset === px) return;
    this.inset = px;
    this.pagesEl.style.paddingInlineEnd = px ? `${px + PAD}px` : "";
    if (this.pdf && this.mode !== "custom") this.applyLayout();
  }

  setReadingWidth(percent: number): void {
    this.readingWidth = percent;
    if (this.pdf) this.applyLayout();
  }

  applySettings(settings: Settings): void {
    // Set on the document root so the page filters also reach thumbnails.
    const root = document.documentElement.style;
    root.setProperty("--pdf-brightness", String(settings.brightness));
    root.setProperty("--pdf-warmth", String(settings.warmth));
    root.setProperty("--pdf-contrast", String(settings.contrast));
    root.setProperty("--pdf-gray", settings.grayscale ? "100" : "0");
    root.setProperty("--pdf-invert", String(settings.pageInvert ?? 0));
    this.pagesEl.dataset.invert = (settings.pageInvert ?? 0) > 0 ? "true" : "false";
    root.setProperty("--page-gap", `${settings.pageGap}px`);
    document.body.dataset.reduceMotion = String(settings.reduceMotion);
    if (this.readingWidth !== settings.readingWidth) this.setReadingWidth(settings.readingWidth);
  }

  /* ---------------- selection ---------------- */

  private selectionTimer: number | undefined;

  private queueSelection(): void {
    window.clearTimeout(this.selectionTimer);
    this.selectionTimer = window.setTimeout(() => this.readSelection(), 12);
  }

  private readSelection(): void {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
      this.hooks.onSelection(null);
      return;
    }
    const range = selection.getRangeAt(0);
    const parts: SelectionPart[] = [];
    const clientRects = Array.from(range.getClientRects()).filter((rect) => rect.width > 1 && rect.height > 1);
    for (const slot of this.slots) {
      if (!slot.text || !range.intersectsNode(slot.wrap)) continue;
      const box = slot.wrap.getBoundingClientRect();
      if (!box.width || !box.height) continue;
      // Only rectangles whose centre lies on this page belong to it.
      const mine = clientRects.filter((rect) => {
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        return cx >= box.left && cx <= box.right && cy >= box.top && cy <= box.bottom;
      });
      const rects = mergeRects(mine.map((rect) => ({
        x: clamp((rect.left - box.left) / box.width, 0, 1),
        y: clamp((rect.top - box.top) / box.height, 0, 1),
        w: clamp(rect.width / box.width, 0, 1),
        h: clamp(rect.height / box.height, 0, 1),
      })));
      if (!rects.length) continue;
      // The text that belongs to this page: clip the range to the page's text layer.
      const clipped = range.cloneRange();
      if (!slot.text.contains(range.startContainer)) clipped.setStart(slot.text, 0);
      if (!slot.text.contains(range.endContainer)) clipped.setEnd(slot.text, slot.text.childNodes.length);
      const text = clipped.toString().replace(/\s+/g, " ").trim();
      parts.push({ page: slot.index, rects, text: text || selection.toString().trim() });
    }
    const text = selection.toString().trim();
    if (!parts.length || !text) {
      this.hooks.onSelection(null);
      return;
    }
    const bounds = range.getBoundingClientRect();
    this.hooks.onSelection({
      text,
      rects: parts[0].rects,
      page: parts[0].page,
      parts,
      anchor: { left: bounds.left, top: bounds.top, width: bounds.width },
    });
  }

  /* ---------------- search ---------------- */

  async pageText(page: number): Promise<string> {
    const cached = this.textCache.get(page);
    if (cached !== undefined) return cached;
    if (!this.pdf) return "";
    const pdfPage = await this.pdf.getPage(page);
    const content = await pdfPage.getTextContent();
    const text = content.items
      .map((item) => ("str" in item ? item.str : ""))
      .join(" ")
      .replace(/\s+/g, " ");
    this.textCache.set(page, text);
    return text;
  }

  /**
   * Search every page. A newer call supersedes an older one (resolves `null`),
   * so quick typing never leaves stale results on screen.
   */
  async search(query: string): Promise<{ page: number; snippet: string; count: number }[] | null> {
    const plan = planSearch(query);
    const token = ++this.searchGen;
    if (!this.pdf || !plan.needles.some((n) => n.length >= 2)) return [];
    const results: { page: number; snippet: string; count: number }[] = [];
    for (let page = 1; page <= this.slots.length; page += 1) {
      const raw = await this.pageText(page);
      if (token !== this.searchGen) return null;
      const hits = searchText(raw, plan);
      if (!hits.length) continue;
      results.push({
        page,
        count: hits.length,
        snippet: raw.slice(Math.max(0, hits[0].start - 48), hits[0].end + 72),
      });
      if (results.length >= 300) break;
    }
    return results;
  }

  /** Highlight every match of the current query inside rendered text layers. */
  setQuery(query: string): void {
    this.plan = planSearch(query);
    for (const slot of this.slots) if (slot.textRendered) this.markMatches(slot);
  }

  /**
   * Mark matches in one page's text layer. Matching runs on the whole page text
   * (spans joined by spaces), so a phrase or a word split over several PDF text
   * items is still found; each hit is then mapped back onto the spans it covers.
   */
  private markMatches(slot: Slot): void {
    if (!slot.text) return;
    const spans = [...slot.text.querySelectorAll<HTMLElement>("span")];
    const originals = spans.map((span) => {
      const original = span.dataset.original ?? span.textContent ?? "";
      span.dataset.original = original;
      return original;
    });
    const starts: number[] = [];
    let offset = 0;
    for (const original of originals) {
      starts.push(offset);
      offset += original.length + 1;
    }
    const hits = searchText(originals.join(" "), this.plan);
    const perSpan = new Map<number, { start: number; end: number }[]>();
    let first = 0;
    for (const hit of hits) {
      while (first < spans.length - 1 && starts[first + 1] <= hit.start) first += 1;
      for (let i = first; i < spans.length && starts[i] < hit.end; i += 1) {
        const from = Math.max(hit.start, starts[i]) - starts[i];
        const to = Math.min(hit.end, starts[i] + originals[i].length) - starts[i];
        if (to > from) {
          const list = perSpan.get(i) ?? [];
          list.push({ start: from, end: to });
          perSpan.set(i, list);
        }
      }
    }
    spans.forEach((span, i) => {
      const ranges = perSpan.get(i);
      if (!ranges) {
        if (span.childElementCount) span.textContent = originals[i];
        return;
      }
      const original = originals[i];
      const parts: (Node | string)[] = [];
      let cursor = 0;
      for (const range of ranges) {
        parts.push(original.slice(cursor, range.start));
        const mark = document.createElement("mark");
        mark.className = "find";
        mark.textContent = original.slice(range.start, range.end);
        parts.push(mark);
        cursor = range.end;
      }
      parts.push(original.slice(cursor));
      span.replaceChildren(...parts);
    });
  }

  /* ---------------- table of contents ---------------- */

  async loadToc(): Promise<TocNodeLike[]> {
    return this.pdf ? this.readToc(this.pdf) : [];
  }

  private async readToc(doc: PDFDocumentProxy): Promise<TocNodeLike[]> {
    try {
      const outline = await doc.getOutline();
      if (!outline?.length) return [];
      const walk = async (items: typeof outline): Promise<TocNodeLike[]> => {
        const out: TocNodeLike[] = [];
        for (const item of items) {
          let page: number | null = null;
          try {
            let dest = item.dest;
            if (typeof dest === "string") dest = await doc.getDestination(dest);
            if (Array.isArray(dest) && dest[0]) {
              page = (await doc.getPageIndex(dest[0] as never)) + 1;
            }
          } catch {
            page = null;
          }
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

  /* ---------------- teardown ---------------- */

  async destroy(): Promise<void> {
    this.loadGen += 1;
    window.cancelAnimationFrame(this.pumpFrame);
    this.pumpFrame = 0;
    for (const slot of this.slots) this.releaseSlot(slot);
    this.slots = [];
    this.pagesEl.innerHTML = "";
    this.hooks.onSelection(null);
    const doc = this.pdf;
    this.pdf = null;
    if (doc) {
      try {
        await doc.destroy();
      } catch {
        /* already destroyed */
      }
    }
    this.current = 1;
    this.navHold = null;
  }
}


export interface TocNodeLike { title: string; page: number | null; items: TocNodeLike[] }
