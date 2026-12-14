/** Sidebar panels: pages, contents, highlights, notes, cards, stats, library, search. */

import { actions } from "../core/actions";
import { icon } from "../core/icons";
import type { IconName } from "../core/icons";
import { t } from "../core/i18n";
import type { StringKey } from "../core/i18n";
import {
  addNote, on, progressOf, refreshStats, setUi, state, updateNote,
} from "../core/store";
import type { PanelName } from "../core/store";
import type { DocumentRecord, Flashcard } from "../core/types";
import { $, el, fmtClock, fmtDate, fmtDuration, fmtNumber, snippet, uid } from "../core/utils";
import { api } from "../core/bridge";
import { cardsToAnkiTsv, generateCards } from "../features/study";
import { comfortAdherence, comfortSnapshot } from "../features/comfort";
import { toast } from "./toast";

const TITLES: Record<PanelName, StringKey> = {
  pages: "navPages",
  contents: "navContents",
  highlights: "navHighlights",
  notes: "navNotes",
  cards: "navCards",
  stats: "navStats",
  library: "navLibrary",
  search: "navSearch",
};

let subs: (() => void)[] = [];

export function mountPanels(): void {
  subs.forEach((off) => off());
  subs = [];
  $("panel-close").innerHTML = icon("x", 15);
  $("panel-close").addEventListener("click", () => actions.togglePanel());
  subs.push(on("doc", () => renderPanel()));
  subs.push(on("page", syncCurrentPage));
  for (const channel of ["marks", "cards", "stats", "docs", "find", "study", "toc"] as const) {
    subs.push(on(channel, () => renderPanel()));
  }
  renderPanel();
}

let lastPanel: string | null = null;

/**
 * Page changes happen on every scroll tick. Rebuilding the whole panel for
 * them (thousands of rows for a big table of contents) froze the UI and threw
 * the scroll position away, so only the "current page" marker is moved.
 */
function syncCurrentPage(): void {
  const doc = state.doc;
  const body = $("panel-body");
  const panel = state.ui.panel;
  if (!doc) return;
  if (panel === "pages") {
    body.querySelectorAll<HTMLElement>(".thumb").forEach((node) => {
      node.setAttribute("aria-current", String(Number(node.dataset.page) === doc.page));
    });
    body.querySelector<HTMLElement>(".thumb[aria-current='true']")?.scrollIntoView({ block: "nearest" });
  } else if (panel === "contents") {
    const rows = [...body.querySelectorAll<HTMLElement>(".toc-row[data-page]")];
    let active: HTMLElement | null = null;
    for (const row of rows) if (Number(row.dataset.page) <= doc.page) active = row;
    rows.forEach((row) => row.setAttribute("aria-current", String(row === active)));
    active?.scrollIntoView({ block: "nearest" });
  } else {
    renderPanel(false);
  }
}

/** Re-render the panel; `force: false` keeps a half-typed note safe. */
export function renderPanel(force = true): void {
  const body = $("panel-body");
  const focused = document.activeElement;
  if (!force && focused && body.contains(focused)
      && (focused.tagName === "TEXTAREA" || focused.tagName === "INPUT")) {
    return;
  }
  const title = $("panel-title");
  const panel = state.ui.panel;
  title.textContent = t(TITLES[panel]);
  $("app").dataset.panel = state.ui.panelOpen ? "open" : "closed";
  const keepScroll = lastPanel === panel ? body.scrollTop : 0;
  // Statistics are fetched once when the panel opens. Fetching on every
  // render would re-render on arrival and loop forever.
  if (panel === "stats" && lastPanel !== "stats") void refreshStats().catch(() => {});
  lastPanel = panel;
  body.innerHTML = "";
  switch (panel) {
    case "pages": renderThumbs(body); break;
    case "contents": renderToc(body); break;
    case "highlights": renderMarksPanel(body); break;
    case "notes": renderNotes(body); break;
    case "cards": renderCards(body); break;
    case "stats": renderStats(body); break;
    case "library": renderLibrary(body); break;
    case "search": renderFind(body); break;
  }
  body.scrollTop = keepScroll;
}

/* ---------------- pages ---------------- */

let thumbCache = new Map<string, HTMLElement[]>();

function renderThumbs(body: HTMLElement): void {
  const doc = state.doc;
  if (!doc) {
    body.append(el("p", { class: "empty", text: t("noDocument") }));
    return;
  }
  const cached = thumbCache.get(doc.record.id);
  const grid = el("div", { class: "thumbs" });
  body.append(grid);

  if (cached && cached.length === doc.numPages) {
    cached.forEach((node, index) => {
      node.setAttribute("aria-current", String(index + 1 === doc.page));
      grid.append(node);
    });
    grid.querySelector<HTMLElement>("[aria-current='true']")?.scrollIntoView({ block: "nearest" });
    return;
  }

  const nodes: HTMLElement[] = [];
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const node = entry.target as HTMLElement;
      observer.unobserve(node);
      void paintThumb(node, Number(node.dataset.page));
    }
  }, { root: body, rootMargin: "300px 0px" });

  for (let page = 1; page <= doc.numPages; page += 1) {
    const node = el("button", { class: "thumb", type: "button", "data-page": String(page) });
    node.append(el("div", { class: "thumb__ph" }), el("span", { text: String(page) }));
    node.setAttribute("aria-current", String(page === doc.page));
    node.addEventListener("click", () => actions.goToPage(page));
    nodes.push(node);
    grid.append(node);
    observer.observe(node);
  }
  thumbCache.set(doc.record.id, nodes);
  if (thumbCache.size > 4) {
    const oldest = [...thumbCache.keys()][0];
    if (oldest && oldest !== doc.record.id) thumbCache.delete(oldest);
  }
  grid.querySelector<HTMLElement>("[aria-current='true']")?.scrollIntoView({ block: "nearest" });
}

async function paintThumb(node: HTMLElement, page: number): Promise<void> {
  const doc = state.doc;
  if (!doc) return;
  try {
    const pdfPage = await doc.pdf.getPage(page);
    const viewport = pdfPage.getViewport({ scale: 0.45 });
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await pdfPage.render({ canvasContext: ctx, viewport }).promise;
    node.querySelector(".thumb__ph")?.replaceWith(canvas);
  } catch {
    /* a broken page keeps its placeholder */
  }
}

export function invalidateThumbs(): void {
  thumbCache = new Map();
}

/* ---------------- contents ---------------- */

function renderToc(body: HTMLElement): void {
  const doc = state.doc;
  if (!doc) {
    body.append(el("p", { class: "empty", text: t("noDocument") }));
    return;
  }
  if (!doc.toc.length) {
    body.append(el("p", { class: "empty", text: t("noToc") }));
    return;
  }
  const list = el("div", { class: "stack" });
  list.style.gap = "1px";
  const walk = (nodes: typeof doc.toc, depth: number): void => {
    for (const node of nodes) {
      const row = el("button", { class: "toc-row", type: "button", "data-depth": String(Math.min(4, depth)) });
      if (node.page) row.dataset.page = String(node.page);
      row.append(el("span", { class: "toc-row__title", text: node.title }));
      if (node.page) row.append(el("span", { class: "toc-row__page", text: String(node.page) }));
      if (node.page) {
        row.setAttribute("aria-current", String(node.page === doc.page));
        row.addEventListener("click", () => actions.goToPage(node.page!));
      } else {
        row.disabled = true;
      }
      list.append(row);
      if (node.items.length) walk(node.items, depth + 1);
    }
  };
  walk(doc.toc, 0);
  body.append(list);
  syncCurrentPage();
}

/* ---------------- highlights, markers, bookmarks ---------------- */

function renderMarksPanel(body: HTMLElement): void {
  const doc = state.doc;
  if (!doc) {
    body.append(el("p", { class: "empty", text: t("noDocument") }));
    return;
  }
  const { highlights, markers, bookmarks } = doc.marks;

  const markerSection = el("div", { class: "section" });
  markerSection.append(el("div", { class: "section__head" }, el("span", { class: "section__title", text: t("markers") })));
  if (!markers.length) {
    markerSection.append(el("p", { class: "hint", text: t("noMarksYet") }));
  } else {
    for (const marker of [...markers].sort((a, b) => a.page - b.page)) {
      const label = marker.kind === "important" ? "markerImportant" : marker.kind === "question" ? "markerQuestion" : "markerReview";
      const glyph: IconName = marker.kind === "important" ? "flag" : marker.kind === "question" ? "question" : "refresh";
      const row = el("button", { class: "item", type: "button" });
      row.innerHTML = `<span class="dot" style="background:var(--accent)"></span>`;
      row.append(el("div", { class: "item__body" },
        el("div", { class: "item__title", text: t(label) }),
        el("div", { class: "item__meta" }, el("span", { text: `${t("page")} ${marker.page}` }))));
      const glyphNode = el("span", { class: "item__page" });
      glyphNode.innerHTML = icon(glyph, 13);
      row.append(glyphNode);
      row.addEventListener("click", () => actions.goToPage(marker.page));
      markerSection.append(row);
    }
  }
  body.append(markerSection);

  const bookmarkSection = el("div", { class: "section" });
  bookmarkSection.append(el("div", { class: "section__head" }, el("span", { class: "section__title", text: t("bookmarks") })));
  if (!bookmarks.length) bookmarkSection.append(el("p", { class: "hint", text: t("noBookmarks") }));
  for (const bookmark of [...bookmarks].sort((a, b) => a.page - b.page)) {
    const row = el("button", { class: "item", type: "button" });
    row.innerHTML = `<span class="item__page">${bookmark.page}</span>`;
    row.append(el("div", { class: "item__body" },
      el("div", { class: "item__title", text: bookmark.label || `${t("page")} ${bookmark.page}` })));
    row.addEventListener("click", () => actions.goToPage(bookmark.page));
    bookmarkSection.append(row);
  }
  body.append(bookmarkSection);

  const hlSection = el("div", { class: "section" });
  hlSection.append(el("div", { class: "section__head" },
    el("span", { class: "section__title", text: `${t("highlights")} · ${highlights.length}` })));
  if (!highlights.length) hlSection.append(el("p", { class: "hint", text: t("noHighlights") }));
  for (const highlight of [...highlights].sort((a, b) => a.page - b.page)) {
    const row = el("div", { class: "item" });
    const dot = el("span", { class: "dot" });
    dot.style.background = highlight.color;
    const bodyEl = el("div", { class: "item__body" },
      el("div", { class: "item__title", text: snippet(highlight.text, 110) }),
      el("div", { class: "item__meta" }, el("span", { text: `${t("page")} ${highlight.page}` })));
    if (highlight.note) bodyEl.append(el("div", { class: "item__meta", text: snippet(highlight.note, 80) }));
    const remove = el("button", { class: "btn btn--icon btn--ghost btn--danger", type: "button", title: t("deleteHighlight") });
    remove.innerHTML = icon("trash", 13);
    remove.addEventListener("click", (event) => {
      event.stopPropagation();
      actions.deleteHighlight(highlight.id);
    });
    row.append(dot, bodyEl, el("div", { class: "item__actions" }, remove));
    row.addEventListener("click", () => actions.goToRect(highlight.page, highlight.rects[0] ?? { x: 0, y: 0, w: 0, h: 0 }));
    hlSection.append(row);
  }
  body.append(hlSection);
}

/* ---------------- notes ---------------- */

function renderNotes(body: HTMLElement): void {
  const doc = state.doc;
  if (!doc) {
    body.append(el("p", { class: "empty", text: t("noDocument") }));
    return;
  }
  const pageNotes = doc.marks.notes.filter((note) => note.page === doc.page);
  const section = el("div", { class: "section" });
  section.append(el("div", { class: "section__head" },
    el("span", { class: "section__title", text: `${t("noteFromSelection")} · ${t("page")} ${doc.page}` })));

  const textarea = el("textarea", { placeholder: t("notePlaceholder"), "aria-label": t("notePlaceholder") });
  textarea.value = pageNotes.map((note) => note.body).join("\n\n");
  const save = el("button", { class: "btn btn--primary btn--sm", type: "button", text: t("save") });
  save.addEventListener("click", () => {
    const value = textarea.value.trim();
    const existing = pageNotes[0];
    if (existing) updateNote(existing.id, value);
    else if (value) addNote({ page: doc.page, body: value });
    toast(t("noteSaved"), "success", 1600);
  });
  section.append(textarea, el("div", { class: "row", style: "margin-top:8px" }, save));
  body.append(section);

  const all = el("div", { class: "section" });
  all.append(el("div", { class: "section__head" },
    el("span", { class: "section__title", text: `${t("notes")} · ${doc.marks.notes.length}` })));
  if (!doc.marks.notes.length) all.append(el("p", { class: "hint", text: t("noNotes") }));
  for (const note of [...doc.marks.notes].sort((a, b) => a.page - b.page)) {
    const row = el("div", { class: "card" });
    row.append(
      el("div", { class: "card__front", text: snippet(note.body, 160) }),
      el("div", { class: "card__meta" },
        el("span", { text: `${t("page")} ${note.page}` }),
        el("span", { text: "·" }),
        el("span", { text: fmtDate(note.updatedAt || note.createdAt, state.settings.lang) })),
    );
    const open = el("button", { class: "btn btn--sm btn--ghost", type: "button", text: t("edit") });
    open.addEventListener("click", () => actions.editNote(note.id));
    const remove = el("button", { class: "btn btn--sm btn--ghost btn--danger", type: "button", text: t("delete") });
    remove.addEventListener("click", () => actions.deleteNote(note.id));
    const go = el("button", { class: "btn btn--sm btn--ghost", type: "button", text: `${t("page")} ${note.page}` });
    go.addEventListener("click", () => actions.goToPage(note.page));
    row.append(el("div", { class: "row", style: "margin-top:8px" }, go, open, remove));
    all.append(row);
  }
  body.append(all);

  const study = el("div", { class: "section" });
  study.append(
    el("div", { class: "section__head" }, el("span", { class: "section__title", text: t("studyTools") })),
    el("p", { class: "hint", text: t("studyToolsNote") }),
  );
  const grid = el("div", { class: "stack" });
  const action = (label: StringKey, run: () => void): void => {
    const node = el("button", { class: "btn btn--outline btn--wide", type: "button", text: t(label) });
    node.addEventListener("click", run);
    grid.append(node);
  };
  action("summarize", () => actions.summarizePage());
  action("concepts", () => actions.keyConcepts());
  action("makeCardsHighlights", () => actions.cardsFromHighlights());
  action("runOcr", () => actions.ocrPage());
  study.append(grid);
  body.append(study);

  if (state.studyHtml) {
    const out = el("div", { class: "section" });
    out.innerHTML = `<div class="section__head"><span class="section__title">${escape(state.studyTitle)}</span></div>${state.studyHtml}`;
    body.append(out);
  }
}

/* ---------------- flashcards ---------------- */

interface ReviewState { queue: Flashcard[]; index: number; flipped: boolean }
let review: ReviewState | null = null;

function renderCards(body: HTMLElement): void {
  const cards = state.cards;
  const head = el("div", { class: "row", style: "margin-bottom:10px;flex-wrap:wrap" });
  const reviewBtn = el("button", { class: "btn btn--primary btn--sm", type: "button", text: t("review") });
  reviewBtn.addEventListener("click", () => {
    if (!cards.length) return toast(t("noCards"), "error");
    review = {
      queue: [...cards].sort((a, b) => (b.unknown - b.known) - (a.unknown - a.known)
        || (a.lastReviewed ?? 0) - (b.lastReviewed ?? 0)),
      index: 0,
      flipped: false,
    };
    renderPanel();
  });
  const exportMd = el("button", { class: "btn btn--sm", type: "button", text: t("exportMd") });
  exportMd.addEventListener("click", () => {
    if (!cards.length) return toast(t("noCards"), "error");
    const text = cards.map((card) => `## ${card.front}\n\n${card.back}\n\n<sub>${card.source} · p.${card.page ?? "–"}</sub>\n`).join("\n");
    void api.saveFile("flashcards.md", text, "text");
  });
  const exportAnki = el("button", { class: "btn btn--sm", type: "button", text: t("exportAnki") });
  exportAnki.addEventListener("click", () => {
    if (!cards.length) return toast(t("noCards"), "error");
    void api.saveFile("flashcards-anki.tsv", cardsToAnkiTsv(cards), "text");
  });
  head.append(reviewBtn, exportMd, exportAnki);
  body.append(head);

  if (review) {
    const card = review.queue[review.index];
    const box = el("div", { class: "review" });
    if (!card) {
      box.append(el("p", { class: "empty", text: t("cardsReviewDone") }));
      const done = el("button", { class: "btn btn--sm", type: "button", text: t("close") });
      done.addEventListener("click", () => { review = null; renderPanel(); });
      box.append(done);
    } else {
      box.append(el("div", { class: "review__count", text: `${t("cardOf")} ${review.index + 1} / ${review.queue.length}` }));
      const face = el("div", { class: "review__card", role: "button", tabindex: "0" });
      face.append(el("div", { text: card.front }));
      if (review.flipped) {
        face.append(el("div", { class: "review__back", text: card.back }));
      }
      const flip = (): void => { review!.flipped = !review!.flipped; renderPanel(); };
      face.addEventListener("click", flip);
      face.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); flip(); }
      });
      const grade = async (known: boolean): Promise<void> => {
        await api.gradeFlashcard(card.id, known, Date.now());
        card.known += known ? 1 : 0;
        card.unknown += known ? 0 : 1;
        card.lastReviewed = Date.now();
        review!.index += 1;
        review!.flipped = false;
        renderPanel();
      };
      const know = el("button", { class: "btn btn--primary btn--sm", type: "button", text: t("know") });
      know.addEventListener("click", () => void grade(true));
      const dont = el("button", { class: "btn btn--sm", type: "button", text: t("dontKnow") });
      dont.addEventListener("click", () => void grade(false));
      box.append(face, el("div", { class: "review__actions" }, dont, know));
    }
    body.append(box);
  }

  if (!cards.length) {
    body.append(el("p", { class: "empty", text: t("noCards") }));
    return;
  }
  for (const card of [...cards].reverse()) {
    const node = el("div", { class: "card" });
    node.append(
      el("div", { class: "card__front", text: card.front }),
      el("div", { class: "card__back", text: card.back }),
    );
    const meta = el("div", { class: "card__meta" },
      el("span", { text: card.source || "—" }),
      el("span", { text: card.page ? `${t("page")} ${card.page}` : "" }),
      el("span", { text: `✓ ${card.known} · ✗ ${card.unknown}` }));
    const go = el("button", { class: "btn btn--sm btn--ghost", type: "button", text: t("jump") });
    go.addEventListener("click", () => {
      if (card.docId && card.page) actions.openHit(card.docId, card.page);
    });
    const remove = el("button", { class: "btn btn--sm btn--ghost btn--danger", type: "button", text: t("delete") });
    remove.addEventListener("click", async () => {
      await api.deleteFlashcard(card.id);
      state.cards = state.cards.filter((item) => item.id !== card.id);
      renderPanel();
    });
    meta.append(go, remove);
    node.append(meta);
    body.append(node);
  }
}

export async function addCards(
  inputs: { text: string; source: string; page: number; docId?: string }[],
): Promise<number> {
  const made = generateCards(inputs, uid);
  const existing = new Set(state.cards.map((card) => card.front.toLowerCase().trim()));
  const fresh = made.filter((card) => !existing.has(card.front.toLowerCase().trim()));
  for (const card of fresh) {
    await api.saveFlashcard(card);
    state.cards.push(card);
  }
  renderPanel();
  return fresh.length;
}

/* ---------------- statistics ---------------- */

function renderStats(body: HTMLElement): void {
  const stats = state.stats;
  if (!stats) {
    body.append(el("p", { class: "empty", text: t("searching") }));
    return;
  }
  const tile = (label: string, value: string, iconName: IconName): HTMLElement => {
    const node = el("div", { class: "card" });
    node.style.display = "flex";
    node.style.alignItems = "center";
    node.style.gap = "10px";
    const glyph = el("span");
    glyph.innerHTML = icon(iconName, 16);
    glyph.style.color = "var(--accent)";
    node.append(glyph, el("div", {},
      el("div", { class: "card__front", text: value }),
      el("div", { class: "card__meta", style: "margin:0", text: label })));
    return node;
  };
  const grid = el("div", { class: "stack" });
  const comfort = comfortSnapshot();
  grid.append(
    tile(t("today"), `${fmtDuration(stats.todaySeconds)} · ${stats.todayPages} ${t("pages")}`, "sun"),
    tile(t("total"), `${fmtDuration(stats.totalSeconds)} · ${stats.totalPages} ${t("pages")}`, "clock"),
    tile(t("streak"), `${stats.streakDays} ${t("days")}`, "sparkle"),
    tile(t("avgSession"), fmtDuration(stats.avgSessionSeconds), "chart"),
    // Eye comfort: measured active reading only — idle, unfocused and break
    // time are never counted as reading (see core/comfort.ts).
    tile(t("comfortToday"), fmtDuration(Math.round(comfort.activeSec)), "leaf"),
    tile(t("comfortBreaks"), `${comfort.breaks} · ${comfortAdherence()}% ${t("comfortAdherence")}`, "check"),
    tile(t("comfortStretch"), `${fmtDuration(Math.round(comfort.continuousSec))} · ${comfort.interruptions} ${t("comfortInterruptions")}`, "clock"),
  );
  body.append(grid);

  const chartSection = el("div", { class: "section" });
  chartSection.append(el("div", { class: "section__head" }, el("span", { class: "section__title", text: t("studyTime") })));
  chartSection.append(weekChart(stats.days));
  body.append(chartSection);

  const sessions = el("div", { class: "section" });
  sessions.append(el("div", { class: "section__head" },
    el("span", { class: "section__title", text: `${t("sessions")} · ${fmtNumber(stats.sessionsCount, state.settings.lang)}` })));
  if (!stats.recentSessions.length) sessions.append(el("p", { class: "hint", text: t("noRecent") }));
  for (const session of stats.recentSessions.slice(0, 6)) {
    const row = el("div", { class: "item" });
    row.append(
      el("span", { class: "item__page", text: fmtDuration(session.seconds) }),
      el("div", { class: "item__body" },
        el("div", { class: "item__title", text: session.docTitle || "—" }),
        el("div", { class: "item__meta", text: `${fmtDate(session.startedAt, state.settings.lang)} · ${session.pages} ${t("pages")}` })),
    );
    sessions.append(row);
  }
  body.append(sessions);
}

function weekChart(days: { day: string; seconds: number }[]): SVGElement {
  const width = 264;
  const height = 96;
  const max = Math.max(60, ...days.map((day) => day.seconds));
  const barWidth = width / Math.max(1, days.length) - 8;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("width", "100%");
  svg.setAttribute("height", String(height));
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", t("studyTime"));
  days.forEach((day, index) => {
    const barHeight = Math.max(3, (day.seconds / max) * (height - 26));
    const x = index * (barWidth + 8) + 2;
    const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    rect.setAttribute("x", String(x));
    rect.setAttribute("y", String(height - 18 - barHeight));
    rect.setAttribute("width", String(barWidth));
    rect.setAttribute("height", String(barHeight));
    rect.setAttribute("rx", "3");
    rect.setAttribute("fill", day.seconds > 0 ? "var(--accent)" : "var(--line-strong)");
    rect.setAttribute("opacity", index === days.length - 1 ? "1" : "0.72");
    svg.append(rect);
    const label = document.createElementNS("http://www.w3.org/2000/svg", "text");
    label.setAttribute("x", String(x + barWidth / 2));
    label.setAttribute("y", String(height - 5));
    label.setAttribute("text-anchor", "middle");
    label.setAttribute("font-size", "9");
    label.setAttribute("fill", "var(--text-faint)");
    label.textContent = day.day.slice(8);
    svg.append(label);
  });
  return svg;
}

/* ---------------- library ---------------- */

function renderLibrary(body: HTMLElement): void {
  const search = el("input", { type: "search", placeholder: t("searchAllPlaceholder"), "aria-label": t("searchAll") });
  const field = el("div", { class: "field" });
  field.innerHTML = `<span style="display:flex;color:var(--text-faint)">${icon("search", 15)}</span>`;
  field.append(search);
  body.append(field);

  let timer: number | undefined;
  search.addEventListener("input", () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void runGlobalSearch(search.value), 280);
  });

  const docsSection = el("div", { class: "section", id: "library-docs" });
  docsSection.style.marginTop = "12px";
  docsSection.append(el("div", { class: "section__head" }, el("span", { class: "section__title", text: t("recentDocs") })));
  if (!state.docs.length) docsSection.append(el("p", { class: "hint", text: t("noRecent") }));
  for (const record of state.docs) docsSection.append(docRow(record));
  body.append(docsSection);

  const results = el("div", { class: "section", id: "library-results" });
  body.append(results);
}

function docRow(record: DocumentRecord): HTMLElement {
  const row = el("div", { class: "item" });
  row.setAttribute("aria-current", String(state.doc?.record.id === record.id));
  const bodyEl = el("div", { class: "item__body" },
    el("div", { class: "item__title", text: record.title }),
    el("div", { class: "item__meta" },
      el("span", { text: `${progressOf(record)}% ${t("progress")}` }),
      el("span", { text: "·" }),
      el("span", { text: `${t("page")} ${record.lastPage}/${record.numPages}` }),
      el("span", { text: "·" }),
      el("span", { text: fmtDate(record.lastOpenedAt, state.settings.lang) })),
  );
  const meter = el("div", { class: "meter" }, el("i", {}));
  (meter.firstElementChild as HTMLElement).style.width = `${progressOf(record)}%`;
  bodyEl.append(meter);
  const actionsRow = el("div", { class: "item__actions" });
  const pin = el("button", { class: "btn btn--icon btn--ghost", type: "button", title: record.favorite ? t("unpin") : t("pin") });
  pin.innerHTML = icon("pin", 13);
  pin.style.color = record.favorite ? "var(--accent)" : "";
  pin.addEventListener("click", (event) => {
    event.stopPropagation();
    actions.setFavorite(record.id, !record.favorite);
  });
  const remove = el("button", { class: "btn btn--icon btn--ghost btn--danger", type: "button", title: t("remove") });
  remove.innerHTML = icon("trash", 13);
  remove.addEventListener("click", (event) => {
    event.stopPropagation();
    actions.removeDoc(record.id);
  });
  actionsRow.append(pin, remove);
  row.append(bodyEl, actionsRow);
  row.addEventListener("click", () => void actions.openRecord(record));
  return row;
}

async function runGlobalSearch(query: string): Promise<void> {
  const host = document.getElementById("library-results");
  if (!host) return;
  host.innerHTML = "";
  if (query.trim().length < 2) return;
  const hits = await api.searchAll(query.trim(), 60);
  host.append(el("div", { class: "section__head" },
    el("span", { class: "section__title", text: `${t("searchAll")} · ${hits.length}` })));
  if (!hits.length) {
    host.append(el("p", { class: "hint", text: t("noResults") }));
    return;
  }
  for (const hit of hits) {
    const row = el("button", { class: "item", type: "button" });
    row.innerHTML = `<span class="dot" style="background:var(--accent)"></span>`;
    row.append(el("div", { class: "item__body" },
      el("div", { class: "item__title", text: snippet(hit.snippet, 120) }),
      el("div", { class: "item__meta" },
        el("span", { text: hit.docTitle }),
        el("span", { text: hit.page ? `${t("page")} ${hit.page}` : "" }))));
    row.addEventListener("click", () => actions.openHit(hit.docId, hit.page));
    host.append(row);
  }
}

/* ---------------- in-document search ---------------- */

function renderFind(body: HTMLElement): void {
  if (!state.doc) {
    body.append(el("p", { class: "empty", text: t("noDocument") }));
    return;
  }
  const head = el("div", { class: "section__head" },
    el("span", { class: "section__title", text: `${t("searchInDoc")} · ${state.findResults.length}` }));
  body.append(head);
  if (!state.findQuery) {
    body.append(el("p", { class: "hint", text: t("searchInDoc") }));
    return;
  }
  if (!state.findResults.length) {
    body.append(el("p", { class: "hint", text: t("noResults") }));
    return;
  }
  for (const hit of state.findResults) {
    const row = el("button", { class: "item", type: "button" });
    row.append(
      el("span", { class: "item__page", text: String(hit.page) }),
      el("div", { class: "item__body" },
        el("div", { class: "item__title", text: `…${snippet(hit.snippet, 110)}…` }),
        el("div", { class: "item__meta", text: `${hit.count} ${t("matches")}` })),
    );
    row.addEventListener("click", () => actions.goToPage(hit.page));
    body.append(row);
  }
}

function escape(text: string): string {
  return text.replace(/[&<>"]/g, (char) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[char] ?? char));
}

export function showStudy(title: string, html: string): void {
  state.studyTitle = title;
  state.studyHtml = html;
  setUi({ panel: "notes", panelOpen: true });
  actions.setPanel("notes");
}
