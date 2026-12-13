/**
 * Reading-time accounting.
 *
 * Time counts only while a document is open, the window is visible and no
 * break screen is up. Progress and session rows are flushed periodically, so a
 * crash or a hard close loses at most a few seconds.
 */

import { api } from "../core/bridge";
import { on, state } from "../core/store";
import { todayLocal, uid } from "../core/utils";
import { isBreaking } from "./breaks";

let active: { id: string; title: string } | null = null;
let startedAt = Date.now();
let lastTick = Date.now();
let pending = 0;      // whole seconds not yet written to the document total
let sessionTotal = 0; // seconds accumulated in the current session
let pages = new Set<number>();
let sessionId = uid();

export function mountSessions(): void {
  on("doc", () => {
    flush();
    active = state.doc ? { id: state.doc.record.id, title: state.doc.record.title } : null;
    startedAt = Date.now();
    lastTick = Date.now();
    pending = 0;
    sessionTotal = 0;
    pages = new Set();
    sessionId = uid();
    if (state.doc) pages.add(state.doc.page);
  });
  on("page", () => {
    if (state.doc) pages.add(state.doc.page);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flush();
  });
  window.addEventListener("beforeunload", () => flush());
  window.setInterval(() => flush(), 20_000);
}

/** Move the clock forward and return the countable seconds since last call. */
function tick(): number {
  const now = Date.now();
  const delta = (now - lastTick) / 1000;
  lastTick = now;
  const counting = state.doc !== null && document.visibilityState === "visible" && !isBreaking();
  return counting ? Math.min(90, delta) : 0;
}

export function flush(): void {
  const elapsed = tick();
  if (elapsed > 0) {
    pending += elapsed;
    sessionTotal += elapsed;
  }
  if (!active) {
    pending = 0;
    sessionTotal = 0;
    return;
  }
  const whole = Math.floor(pending);
  if (whole >= 1) {
    pending -= whole;
    void api.addReadSeconds(active.id, whole).catch(() => {});
  }
  const total = Math.round(sessionTotal);
  if (total >= 1) {
    void api.recordSession({
      id: sessionId,
      docId: active.id,
      docTitle: active.title,
      startedAt,
      endedAt: Date.now(),
      seconds: total,
      pages: pages.size,
      day: todayLocal(),
    }).catch(() => {});
  }
}

export function saveProgress(page: number): void {
  const doc = state.doc;
  if (!doc) return;
  void api.saveProgress(doc.record.id, page, Date.now()).catch(() => {});
}
