/** Rail, top bar and reading dock. */

import { actions } from "../core/actions";
import { icon } from "../core/icons";
import type { IconName } from "../core/icons";
import { t } from "../core/i18n";
import type { StringKey } from "../core/i18n";
import { emit, on, progressOf, setUi, state, setPage, setTool } from "../core/store";
import type { PanelName, Tool } from "../core/store";
import { $, el, fmtNumber } from "../core/utils";
import { history } from "../core/undo";
import { themeName } from "./theme";

const RAIL: { panel: PanelName; icon: IconName; label: StringKey }[] = [
  { panel: "pages", icon: "layers", label: "navPages" },
  { panel: "contents", icon: "list", label: "navContents" },
  { panel: "highlights", icon: "marker", label: "navHighlights" },
  { panel: "notes", icon: "note", label: "navNotes" },
  { panel: "cards", icon: "cards", label: "navCards" },
  { panel: "stats", icon: "chart", label: "navStats" },
  { panel: "library", icon: "library", label: "navLibrary" },
];

function button(className: string, iconName: IconName, label: string, onClick: () => void, size = 18): HTMLButtonElement {
  const node = el("button", { class: className, type: "button", title: label, "aria-label": label });
  node.innerHTML = icon(iconName, size);
  node.addEventListener("click", onClick);
  return node;
}

/* ---------------- rail ---------------- */

export function mountRail(): void {
  const rail = $("rail");
  rail.innerHTML = "";
  const brand = el("div", { class: "rail__brand", title: "Lumen" });
  brand.innerHTML = icon("book", 19);
  rail.append(brand);

  for (const item of RAIL) {
    const node = button("rail__btn", item.icon, t(item.label), () => {
      if (state.ui.panel === item.panel && state.ui.panelOpen) actions.togglePanel();
      else {
        setUi({ panel: item.panel, panelOpen: true });
        actions.setPanel(item.panel);
      }
    });
    node.dataset.panel = item.panel;
    rail.append(node);
  }

  rail.append(el("div", { class: "rail__spacer" }));

  const palette = button("rail__btn", "search", t("cmdSearchAll"), () => actions.showPalette());
  palette.dataset.panel = "palette";
  const settings = button("rail__btn", "sliders", t("settings"), () => actions.openSettings());
  const help = button("rail__btn", "help", t("shortcuts"), () => actions.showShortcuts());
  rail.append(palette, settings, help);
  syncRail();
}

export function syncRail(): void {
  document.querySelectorAll<HTMLElement>(".rail__btn[data-panel]").forEach((node) => {
    const active = node.dataset.panel === state.ui.panel && state.ui.panelOpen;
    node.setAttribute("aria-current", String(active));
  });
  const badges: Partial<Record<PanelName, number>> = {
    highlights: state.doc?.marks.highlights.length ?? 0,
    notes: state.doc?.marks.notes.length ?? 0,
    cards: state.cards.length,
  };
  document.querySelectorAll<HTMLElement>(".rail__btn[data-panel]").forEach((node) => {
    const count = badges[node.dataset.panel as PanelName];
    if (count) node.dataset.badge = count > 99 ? "99+" : String(count);
    else delete node.dataset.badge;
  });
}

/* ---------------- top bar ---------------- */

let findInput: HTMLInputElement | null = null;

export function mountTopbar(): void {
  const cluster = $("topbar-cluster");
  cluster.innerHTML = "";

  const findWrap = el("div", { class: "field", id: "find-field" });
  findWrap.style.width = "210px";
  findWrap.hidden = true;
  findWrap.innerHTML = `<span style="display:flex;color:var(--text-faint)">${icon("search", 15)}</span>`;
  findInput = el("input", { type: "search", placeholder: t("searchInDoc"), "aria-label": t("searchInDoc") });
  findWrap.append(findInput);
  const findCount = el("span", { class: "control__value", id: "find-count" });
  findWrap.append(findCount);

  const findBtn = button("btn btn--icon btn--ghost", "search", t("searchInDoc"), () => {
    const open = !state.ui.findOpen;
    setUi({ findOpen: open });
    findWrap.hidden = !open;
    if (open) findInput?.focus();
    else if (findInput) {
      findInput.value = "";
      actions.find("");
    }
  });

  const focusChip = el("button", { class: "focus-chip", id: "focus-chip", type: "button", title: t("focusMode") });
  focusChip.hidden = true;

  const breakBtn = button("btn btn--icon btn--ghost", "leaf", t("takeBreak"), () => actions.startBreak());
  breakBtn.id = "break-now";
  const themeBtn = button("btn btn--icon btn--ghost", "sun", t("theme"), () => actions.cycleTheme());
  const settingsBtn = button("btn btn--icon btn--ghost", "sliders", t("settings"), () => actions.openSettings());
  const panelBtn = button("btn btn--icon btn--ghost", "panel", t("hidePanel"), () => actions.togglePanel());

  cluster.append(findWrap, findBtn, focusChip, breakBtn, themeBtn, settingsBtn, panelBtn);

  let timer: number | undefined;
  findInput.addEventListener("input", () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => actions.find(findInput?.value ?? ""), 260);
  });
  findInput.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      setUi({ findOpen: false });
      findWrap.hidden = true;
      if (findInput) findInput.value = "";
      actions.find("");
    }
  });
  syncTopbar();
}

export function syncTopbar(): void {
  const doc = state.doc;
  const name = $("doc-name");
  const meta = $("doc-meta");
  if (!doc) {
    name.textContent = t("appName");
    meta.textContent = "";
  } else {
    name.textContent = doc.record.title;
    const progress = progressOf({ ...doc.record, lastPage: doc.page, numPages: doc.numPages });
    meta.textContent = `${fmtNumber(doc.numPages, state.settings.lang)} ${t("pages")} · ${progress}%`;
    document.title = `${doc.record.title} — ${t("appName")}`;
  }
  const field = $("find-field");
  if (field) field.hidden = !state.ui.findOpen;
  const themeBtn = document.querySelector<HTMLElement>("#topbar-cluster .btn[title='" + t("theme") + "']");
  void themeBtn;
  const panelBtn = document.querySelector<HTMLElement>("#topbar-cluster .btn[title='" + t("hidePanel") + "']");
  void panelBtn;
  const chip = $("focus-chip");
  if (chip) chip.title = `${t("focusMode")} · ${t("theme")}: ${t(themeName(state.settings.theme))}`;
}

/* ---------------- document tabs ---------------- */

export function renderTabs(): void {
  const strip = document.getElementById("doc-tabs");
  if (!strip) return;
  strip.setAttribute("aria-label", t("openTabs"));
  strip.hidden = state.tabs.length < 2;
  strip.innerHTML = "";
  for (const tab of state.tabs) {
    const active = state.doc?.record.id === tab.record.id;
    const node = el("div", { class: "tab", role: "tab", "aria-selected": String(active) });
    node.dataset.active = String(active);
    node.dataset.docId = tab.record.id;
    const label = el("button", {
      class: "tab__label", type: "button", title: tab.record.title, text: tab.record.title,
    });
    label.addEventListener("click", () => void actions.activateTab(tab.record.id));
    const close = el("button", {
      class: "tab__close", type: "button",
      title: `${t("closeTab")}: ${tab.record.title}`,
      "aria-label": `${t("closeTab")}: ${tab.record.title}`,
    });
    close.innerHTML = icon("x", 12);
    close.addEventListener("click", () => void actions.closeTab(tab.record.id));
    node.append(label, close);
    strip.append(node);
  }
}

export function setFindCount(count: number, total: number): void {
  const node = $("find-count");
  if (!node) return;
  node.textContent = total ? `${count}/${total}` : "";
}

/* ---------------- dock ---------------- */

export function mountDock(): void {
  const dock = $("dock-inner");
  dock.innerHTML = "";

  const prev = button("btn btn--icon", "left", t("prev"), () => actions.goToPage(state.doc ? state.doc.page - 1 : 1), 17);
  const next = button("btn btn--icon", "right", t("next"), () => actions.goToPage(state.doc ? state.doc.page + 1 : 1), 17);

  const pageWrap = el("div", { class: "dock__page" });
  const pageInput = el("input", { type: "text", inputmode: "numeric", "aria-label": t("page"), id: "page-input" });
  pageInput.value = "1";
  const pageTotal = el("span", { id: "page-total", text: "/ 0" });
  pageWrap.append(pageInput, pageTotal);

  pageInput.addEventListener("change", () => {
    const value = Number.parseInt(pageInput.value, 10);
    if (Number.isFinite(value)) actions.goToPage(value);
    else if (state.doc) pageInput.value = String(state.doc.page);
  });
  pageInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") (event.target as HTMLInputElement).blur();
    if (event.key === "Escape") {
      if (state.doc) pageInput.value = String(state.doc.page);
      (event.target as HTMLInputElement).blur();
    }
  });

  const zoomOut = button("btn btn--icon", "minus", t("zoomOut"), () => actions.zoomBy(1 / 1.15), 16);
  const zoomLabel = el("button", { class: "btn", type: "button", title: t("fitWidth"), id: "zoom-label", text: "100%" });
  zoomLabel.addEventListener("click", () => actions.setZoom("width"));
  const zoomIn = button("btn btn--icon", "plus", t("zoomIn"), () => actions.zoomBy(1.15), 16);
  const fit = button("btn btn--icon", "fit", t("fitWidth"), () => actions.setZoom("width"), 16);

  const toolButtons: { tool: Tool; icon: IconName; label: StringKey }[] = [
    { tool: "pen", icon: "pen", label: "pen" },
    { tool: "highlighter", icon: "marker", label: "highlighter" },
    { tool: "eraser", icon: "eraser", label: "eraser" },
  ];
  const toolNodes = toolButtons.map((item) => {
    const node = button("btn btn--icon", item.icon, t(item.label), () => {
      actions.setTool(state.ui.tool === item.tool ? "none" : item.tool);
    }, 16);
    node.dataset.tool = item.tool;
    return node;
  });

  const markerDefs: { kind: "important" | "question" | "review"; icon: IconName; label: StringKey }[] = [
    { kind: "important", icon: "flag", label: "markerImportant" },
    { kind: "question", icon: "question", label: "markerQuestion" },
    { kind: "review", icon: "refresh", label: "markerReview" },
  ];
  const markerNodes = markerDefs.map((item) => {
    const node = button("btn btn--icon", item.icon, t(item.label), () => actions.toggleMarker(item.kind), 16);
    node.dataset.marker = item.kind;
    return node;
  });

  const bookmark = button("btn btn--icon", "bookmark", t("bookmark"), () => actions.toggleBookmark(), 16);
  bookmark.id = "dock-bookmark";
  const note = button("btn btn--icon", "note", t("addNote"), () => actions.newNote(state.doc?.page ?? 1), 16);

  const sep = () => el("div", { class: "dock__sep" });
  dock.append(
    el("div", { class: "dock__group" }, prev, pageWrap, next),
    sep(),
    el("div", { class: "dock__group" }, zoomOut, zoomLabel, zoomIn, fit),
    sep(),
    el("div", { class: "dock__group" }, ...toolNodes),
    sep(),
    el("div", { class: "dock__group" }, ...markerNodes),
    sep(),
    el("div", { class: "dock__group" }, bookmark, note),
  );

  syncDock();
}

export function syncDock(): void {
  const doc = state.doc;
  const input = document.getElementById("page-input") as HTMLInputElement | null;
  const total = document.getElementById("page-total");
  const zoom = document.getElementById("zoom-label");
  if (input && doc && document.activeElement !== input) input.value = String(doc.page);
  if (total) total.textContent = `/ ${doc ? fmtNumber(doc.numPages, state.settings.lang) : 0}`;
  if (zoom) zoom.textContent = `${Math.round((state.viewerScale ?? 1) * 100)}%`;
  document.querySelectorAll<HTMLElement>("[data-tool]").forEach((node) => {
    node.setAttribute("aria-pressed", String(state.ui.tool === node.dataset.tool));
  });
  const marks = doc?.marks;
  const page = doc?.page ?? 0;
  const bookmark = document.getElementById("dock-bookmark");
  bookmark?.setAttribute("aria-pressed", String(!!marks?.bookmarks.some((b) => b.page === page)));
  document.querySelectorAll<HTMLElement>("[data-marker]").forEach((node) => {
    node.setAttribute("aria-pressed", String(!!marks?.markers.some((m) => m.page === page && m.kind === node.dataset.marker)));
  });
  const dockEl = $("dock");
  if (dockEl) dockEl.dataset.hidden = String(!doc);
  if (state.ui.tool !== "none") renderToolOptions();
  else document.getElementById("tool-options")?.remove();
}

/* ---------------- tool options ---------------- */

function renderToolOptions(): void {
  const existing = document.getElementById("tool-options");
  const stage = $("stage");
  const box = existing ?? el("div", { class: "toolopts", id: "tool-options" });
  box.innerHTML = "";
  const swatches = el("div", { class: "row" });
  for (const color of state.settings.highlightColors.concat(["#d64545", "#3f3f3f"])) {
    const swatch = el("button", {
      class: "swatch",
      type: "button",
      title: color,
      "aria-label": color,
    });
    swatch.style.background = color;
    swatch.addEventListener("click", () => {
      state.brushColor = color;
      emit("ui");
    });
    if (state.brushColor === color) swatch.style.outline = "2px solid var(--text)";
    swatches.append(swatch);
  }
  const size = el("input", { type: "range", min: "1", max: "14", step: "1", "aria-label": "size" });
  size.value = String(state.brushWidth);
  size.addEventListener("input", () => {
    state.brushWidth = Number(size.value);
    emit("ui");
  });
  const opacity = el("input", { type: "range", min: "15", max: "100", step: "5", "aria-label": "opacity" });
  opacity.value = String(Math.round(state.brushOpacity * 100));
  opacity.addEventListener("input", () => {
    state.brushOpacity = Number(opacity.value) / 100;
    emit("ui");
  });
  const clear = button("btn btn--sm btn--ghost", "trash", t("clearInk"), () => actions.clearInk(), 14);
  const undo = button("btn btn--sm btn--ghost", "undo", t("undo"), () => actions.undo(), 14);
  const redo = button("btn btn--sm btn--ghost", "redo", t("redo"), () => actions.redo(), 14);
  undo.setAttribute("aria-label", `${t("undo")} (Ctrl+Z)`);
  undo.title = `${t("undo")} (Ctrl+Z)`;
  undo.disabled = !history.canUndo;
  redo.setAttribute("aria-label", `${t("redo")} (Ctrl+Shift+Z)`);
  redo.title = `${t("redo")} (Ctrl+Shift+Z)`;
  redo.disabled = !history.canRedo;
  box.append(
    swatches,
    el("div", { class: "toolopts__row" }, el("span", { class: "control__value", text: t("pen") }), size),
    el("div", { class: "toolopts__row" }, el("span", { class: "control__value", text: "α" }), opacity),
    el("div", { class: "toolopts__row" }, undo, redo),
    clear,
  );
  if (!existing) stage.append(box);
}

let subs: (() => void)[] = [];

export function mountShell(): void {
  subs.forEach((off) => off());
  subs = [];
  mountRail();
  mountTopbar();
  mountDock();
  renderTabs();
  subs.push(on("doc", () => {
    syncRail();
    syncTopbar();
    syncDock();
    renderTabs();
  }));
  subs.push(on("page", () => {
    syncDock();
    syncTopbar();
  }));
  subs.push(on("marks", () => {
    syncRail();
    syncDock();
  }));
  subs.push(on("cards", () => syncRail()));
  subs.push(on("settings", () => {
    syncTopbar();
    syncDock();
  }));
  subs.push(on("ui", () => {
    syncRail();
    syncDock();
    const panelBtn = document.querySelector<HTMLElement>("#topbar-cluster .btn:last-child");
    panelBtn?.setAttribute("title", state.ui.panelOpen ? t("hidePanel") : t("showPanel"));
  }));
}

/** Exposed for keyboard shortcuts that need to move the page cursor. */
export function focusPageInput(): void {
  const input = document.getElementById("page-input") as HTMLInputElement | null;
  input?.focus();
  input?.select();
}

export function jumpPage(delta: number): void {
  if (!state.doc) return;
  setPage(state.doc.page + delta);
  actions.goToPage(state.doc.page);
}

export function cycleTool(tool: Tool): void {
  setTool(state.ui.tool === tool ? "none" : tool);
}
