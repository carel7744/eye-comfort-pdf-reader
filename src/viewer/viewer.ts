/**
 * Continuous-scroll PDF surface.
 *
 * Pages are laid out as lightweight slots; only pages near the viewport get a
 * canvas and a text layer, so a 900-page book opens as fast as a 9-page paper
 * and memory stays bounded. Annotations are drawn on separate layers and are
 * stored page-relative (0..1), so they survive any zoom level.
 */

import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import "pdfjs-dist/web/pdf_viewer.css";
import type { PDFDocumentProxy, PDFPageProxy, PageViewport } from "pdfjs-dist";
import type { Rect, Settings, Stroke } from "../core/types";
import { marksFor } from "../core/store";
import { clamp, uid } from "../core/utils";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export interface SelectionInfo {
  text: string;
  rects: Rect[];
  page: number;
  anchor: { left: number; top: number; width: number };
}

export interface ViewerHooks {
  onPage(page: number): void;
  onSelection(selection: SelectionInfo | null): void;
  onCreateStroke(stroke: Stroke): void;
  onEraseStroke(id: string): void;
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
  width: number;
  height: number;
  ratio: number;
  busy: boolean;
  rendered: boolean;
  textRendered: boolean;
}

const PAD = 24;
const RENDER_MARGIN = "900px 0px";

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
  private brush = { color: "#d64545", width: 3, opacity: 0.9 };
  private observer: IntersectionObserver | null = null;
  private liveStroke: Stroke | null = null;
  private livePoints: { x: number; y: number }[] = [];
  private drawing = false;
  private query = "";
  private textCache = new Map<number, string>();
  private readingWidth = 100;

  constructor(host: HTMLElement, pagesEl: HTMLElement, hooks: ViewerHooks) {
    this.host = host;
    this.pagesEl = pagesEl;
    this.hooks = hooks;
    this.host.addEventListener("scroll", () => this.onScroll(), { passive: true });
    document.addEventListener("selectionchange", () => this.queueSelection());
    window.addEventListener("resize", () => {
      if (!this.pdf) return;
      if (this.mode !== "custom") this.relayout();
    });
  }

  get isOpen(): boolean { return this.pdf !== null; }
  get pdfDocument(): PDFDocumentProxy | null { return this.pdf; }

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
    this.docId = docId;
    this.textCache.clear();
    this.pagesEl.innerHTML = "";
    this.slots = [];
    const doc = await pdfjs.getDocument({
      data: bytes.slice(0),
      cMapUrl: "/pdfjs/cmaps/",
      cMapPacked: true,
      standardFontDataUrl: "/pdfjs/standard_fonts/",
      isEvalSupported: false,
    }).promise;
    this.pdf = doc;

    const first = await doc.getPage(1);
    const base = first.getViewport({ scale: 1 });
    this.baseWidth = base.width;
    this.baseHeight = base.height;
    this.scale = this.computeScale();

    for (let i = 1; i <= doc.numPages; i += 1) {
      const slot = this.createSlot(i);
      this.slots.push(slot);
      this.pagesEl.append(slot.wrap);
    }
    this.relayout();
    this.observe();
    this.goToPage(initialPage, false);
    // The outline of a big textbook can hold thousands of entries; reading it
    // must never hold the document back. Callers fetch it with `loadToc()`.
    return { numPages: doc.numPages, toc: [] };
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
    return {
      index, wrap, placeholder, hl,
      canvas: null, ink: null, text: null,
      width: 0, height: 0, ratio: this.baseHeight / this.baseWidth,
      busy: false, rendered: false, textRendered: false,
    };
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

  private relayout(): void {
    this.scale = this.computeScale();
    this.hooks.onScaleChange?.(this.scale, this.mode);
    this.pagesEl.style.setProperty("--scale-factor", String(this.scale));
    for (const slot of this.slots) {
      slot.width = Math.round(this.baseWidth * this.scale * (slot.ratio > 0 ? 1 : 1));
      slot.height = Math.round(slot.width * slot.ratio);
      slot.wrap.style.width = `${slot.width}px`;
      slot.wrap.style.height = `${slot.height}px`;
      if (slot.canvas) {
        slot.canvas.style.width = `${slot.width}px`;
        slot.canvas.style.height = `${slot.height}px`;
      }
      if (slot.ink) {
        slot.ink.style.width = `${slot.width}px`;
        slot.ink.style.height = `${slot.height}px`;
      }
      slot.wrap.style.setProperty("--scale-factor", String(this.scale));
    }
    this.goToPage(this.current, false);
    this.renderVisible();
  }

  private observe(): void {
    this.observer?.disconnect();
    this.observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const index = Number((entry.target as HTMLElement).dataset.page);
          const slot = this.slots[index - 1];
          if (!slot) continue;
          if (entry.isIntersecting) void this.renderSlot(slot);
          else this.releaseSlot(slot);
        }
      },
      { root: this.host, rootMargin: RENDER_MARGIN },
    );
    for (const slot of this.slots) this.observer.observe(slot.wrap);
  }

  private renderVisible(): void {
    const top = this.host.scrollTop - 900;
    const bottom = this.host.scrollTop + this.host.clientHeight + 900;
    for (const slot of this.slots) {
      const offset = slot.wrap.offsetTop;
      if (offset + slot.height >= top && offset <= bottom) void this.renderSlot(slot);
      else this.releaseSlot(slot);
    }
  }

  /* ---------------- rendering ---------------- */

  private async renderSlot(slot: Slot): Promise<void> {
    if (!this.pdf || slot.rendered || slot.busy) return;
    slot.busy = true;
    const token = `${slot.index}:${this.scale}`;
    try {
      const page: PDFPageProxy = await this.pdf.getPage(slot.index);
      const viewport = page.getViewport({ scale: this.scale });
      const width = Math.round(viewport.width);
      const height = Math.round(viewport.height);
      if (width !== slot.width || height !== slot.height) {
        slot.width = width;
        slot.height = height;
        slot.ratio = height / width;
        slot.wrap.style.width = `${width}px`;
        slot.wrap.style.height = `${height}px`;
      }
      const dpr = outputScale(width, height);
      const canvas = slot.canvas ?? document.createElement("canvas");
      canvas.className = "page__canvas";
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      if (!slot.canvas) {
        slot.canvas = canvas;
        slot.wrap.insertBefore(canvas, slot.placeholder);
      }
      const ctx = canvas.getContext("2d", { alpha: false });
      if (!ctx) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({
        canvasContext: ctx,
        viewport,
        transform: [dpr, 0, 0, dpr, 0, 0],
      }).promise;
      if (token !== `${slot.index}:${this.scale}`) return;

      slot.placeholder.style.display = "none";
      slot.rendered = true;
      await this.renderText(slot, page, viewport);
      this.paintMarks(slot);
    } catch (error) {
      console.error(`page ${slot.index} failed to render`, error);
    } finally {
      slot.busy = false;
    }
  }

  private async renderText(slot: Slot, page: PDFPageProxy, viewport: PageViewport): Promise<void> {
    if (slot.textRendered && slot.text) return;
    const container = slot.text ?? document.createElement("div");
    container.className = "textLayer";
    container.style.setProperty("--scale-factor", String(this.scale));
    if (!slot.text) {
      slot.text = container;
      slot.wrap.append(container);
    }
    container.innerHTML = "";
    try {
      const layer = new pdfjs.TextLayer({
        textContentSource: page.streamTextContent(),
        container,
        viewport,
      });
      await layer.render();
      slot.textRendered = true;
      if (this.query) this.markMatches(slot);
    } catch (error) {
      console.error("text layer failed", error);
    }
  }

  private releaseSlot(slot: Slot): void {
    if (!slot.rendered && !slot.textRendered) return;
    if (slot.canvas) {
      slot.canvas.width = 0;
      slot.canvas.height = 0;
      slot.canvas.remove();
      slot.canvas = null;
    }
    if (slot.text) {
      slot.text.remove();
      slot.text = null;
    }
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
      if (slot.rendered || slot.canvas || slot.ink) this.paintMarks(slot);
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
        if (slot.rendered) this.paintInk(slot, marksFor(slot.index).strokes);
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
    this.host.scrollTo({ top: Math.max(0, target.wrap.offsetTop - 10), behavior });
    this.setCurrent(target.index);
  }

  /** Scroll so a specific page rect (0..1 within the page) is centred. */
  goToRect(page: number, rect: Rect): void {
    const slot = this.slots[page - 1];
    if (!slot) return;
    const top = slot.wrap.offsetTop + rect.y * slot.height - this.host.clientHeight * 0.35;
    this.host.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
    this.setCurrent(page);
  }

  private setCurrent(page: number): void {
    if (page === this.current) return;
    this.current = page;
    this.hooks.onPage(page);
  }

  private onScroll(): void {
    if (!this.slots.length) return;
    const mid = this.host.scrollTop + this.host.clientHeight * 0.4;
    let candidate = this.current;
    for (const slot of this.slots) {
      const top = slot.wrap.offsetTop;
      if (top <= mid && top + slot.height > mid) {
        candidate = slot.index;
        break;
      }
      if (top > mid) break;
    }
    if (candidate !== this.current) this.setCurrent(candidate);
  }

  setZoomMode(mode: "width" | "page" | "custom", scale?: number): void {
    this.mode = mode;
    if (mode === "custom" && scale) this.scale = clamp(scale, 0.15, 6);
    this.relayout();
  }

  zoomBy(factor: number): void {
    this.mode = "custom";
    this.scale = clamp(this.scale * factor, 0.15, 6);
    this.relayout();
  }

  /** Reserve space for an overlay panel so fit-to-width still fits the visible area. */
  setInset(px: number): void {
    if (this.inset === px) return;
    this.inset = px;
    this.pagesEl.style.paddingInlineEnd = px ? `${px + PAD}px` : "";
    if (this.pdf && this.mode !== "custom") this.relayout();
  }

  setReadingWidth(percent: number): void {
    this.readingWidth = percent;
    this.relayout();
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
    const node = range.startContainer;
    const element = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
    const pageEl = element?.closest<HTMLElement>(".page");
    if (!pageEl) {
      this.hooks.onSelection(null);
      return;
    }
    const pageIndex = Number(pageEl.dataset.page);
    const box = pageEl.getBoundingClientRect();
    const rects = Array.from(range.getClientRects())
      .filter((rect) => rect.width > 1 && rect.height > 1)
      .map((rect) => ({
        x: clamp((rect.left - box.left) / box.width, 0, 1),
        y: clamp((rect.top - box.top) / box.height, 0, 1),
        w: clamp(rect.width / box.width, 0, 1),
        h: clamp(rect.height / box.height, 0, 1),
      }));
    const text = selection.toString().trim();
    if (!rects.length || !text) {
      this.hooks.onSelection(null);
      return;
    }
    const bounds = range.getBoundingClientRect();
    this.hooks.onSelection({
      text,
      rects,
      page: pageIndex,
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

  async search(query: string): Promise<{ page: number; snippet: string; count: number }[]> {
    const needle = query.trim().toLowerCase();
    if (!this.pdf || needle.length < 2) return [];
    const results: { page: number; snippet: string; count: number }[] = [];
    for (let page = 1; page <= this.slots.length; page += 1) {
      const text = await this.pageText(page);
      const haystack = text.toLowerCase();
      let index = haystack.indexOf(needle);
      if (index === -1) continue;
      let count = 0;
      while (index !== -1) {
        count += 1;
        index = haystack.indexOf(needle, index + needle.length);
      }
      const first = haystack.indexOf(needle);
      results.push({
        page,
        count,
        snippet: text.slice(Math.max(0, first - 48), first + needle.length + 72),
      });
      if (results.length >= 300) break;
    }
    return results;
  }

  /** Highlight every match of the current query inside rendered text layers. */
  setQuery(query: string): void {
    this.query = query.trim();
    for (const slot of this.slots) if (slot.textRendered) this.markMatches(slot);
  }

  private markMatches(slot: Slot): void {
    if (!slot.text) return;
    const needle = this.query.toLowerCase();
    const spans = slot.text.querySelectorAll("span");
    spans.forEach((span) => {
      const original = span.dataset.original ?? span.textContent ?? "";
      span.dataset.original = original;
      if (!needle || needle.length < 2 || !original.toLowerCase().includes(needle)) {
        if (span.innerHTML !== original) span.textContent = original;
        return;
      }
      const lower = original.toLowerCase();
      const parts: (Node | string)[] = [];
      let cursor = 0;
      let index = lower.indexOf(needle);
      while (index !== -1) {
        parts.push(original.slice(cursor, index));
        const mark = document.createElement("mark");
        mark.className = "find";
        mark.textContent = original.slice(index, index + needle.length);
        parts.push(mark);
        cursor = index + needle.length;
        index = lower.indexOf(needle, cursor);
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
    this.observer?.disconnect();
    this.observer = null;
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
  }
}

/**
 * Backing-store scale for a page canvas. Always at least 2x (supersampling
 * keeps small text crisp even on a 100 % display), up to 3x, and reduced only
 * when a single page would exceed the pixel budget.
 */
export function outputScale(width: number, height: number): number {
  const wanted = Math.min(3, Math.max(window.devicePixelRatio || 1, 2));
  const budget = 20_000_000; // pixels per page canvas
  const fit = Math.sqrt(budget / Math.max(1, width * height));
  return Math.max(1, Math.min(wanted, fit));
}

export interface TocNodeLike { title: string; page: number | null; items: TocNodeLike[] }
