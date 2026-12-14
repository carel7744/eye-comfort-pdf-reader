/**
 * Eye Comfort Engine glue.
 *
 * Scheduling stays in `core/timing.ts`; this file feeds the pure engine
 * (`core/comfort.ts`) with the real input/visibility state, persists the day's
 * counters, and gives the gentle warning that a break is coming up.
 *
 * Input tracking is passive and cheap: one timestamp, updated by a handful of
 * listeners that are attached once, so there is no listener growth and no
 * second timer competing with `features/breaks.ts`.
 */

import { t } from "../core/i18n";
import { ComfortEngine, adherence } from "../core/comfort";
import type { ComfortLog, ComfortSnapshot } from "../core/comfort";
import { flushSettings, setComfortLog, state } from "../core/store";
import { todayLocal } from "../core/utils";
import { toast } from "../ui/toast";
import { breakSnapshot, isBreaking } from "./breaks";

const engine = new ComfortEngine(
  (now) => todayLocal(new Date(now)),
  () => {
    const idle = Math.max(15, Math.round(state.settings.comfortIdleSec));
    return { idleSec: idle, awaySec: Math.max(idle * 2, 120) };
  },
  Date.now(),
);

let lastInputAt = Date.now();
let lastSavedAt = Date.now();
let warnedCycle = "";
let loop: number | undefined;

const markInput = (): void => {
  lastInputAt = Date.now();
};

export function mountComfort(): void {
  engine.adopt(state.settings.comfortLog ?? null);
  for (const type of ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"] as const) {
    window.addEventListener(type, markInput, { passive: true });
  }
  window.addEventListener("focus", markInput);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") save();
  });
  window.addEventListener("beforeunload", save);
  window.clearInterval(loop);
  loop = window.setInterval(step, 1000);
  step();
}

export function comfortSnapshot(): ComfortSnapshot {
  return engine.snapshot();
}

export function comfortAdherence(): number {
  return adherence(engine.dayLog());
}

function save(): void {
  setComfortLog(engine.dayLog());
  lastSavedAt = Date.now();
  flushSettings();
}

function step(): void {
  const now = Date.now();
  const result = engine.tick(now, {
    visible: document.visibilityState === "visible",
    focused: document.hasFocus(),
    breaking: isBreaking(),
    lastInputAt,
  });
  if (result.rolledFrom) setComfortLog(result.rolledFrom);
  warnBeforeBreak(result.snapshot);
  if (now - lastSavedAt >= 20_000) save();
}

/**
 * One gentle heads-up shortly before a break, never repeated for the same
 * break, and never while the break screen is already up.
 */
function warnBeforeBreak(snapshot: ComfortSnapshot): void {
  const warnSec = Math.round(state.settings.preBreakWarnSec);
  if (!state.settings.breaksEnabled || state.settings.breaksPaused || warnSec <= 0) return;
  if (snapshot.activity !== "active") return;
  const breaks = breakSnapshot();
  if (breaks.phase !== "working" || breaks.untilBreakSec > warnSec) return;
  const cycle = `${breaks.completed}:${breaks.long}`;
  if (cycle === warnedCycle) return;
  warnedCycle = cycle;
  toast(`${t("breakSoon")} · ${Math.max(1, breaks.untilBreakSec)}s`, "info", 4200);
}

/** Exposed for the e2e tests and the diagnostics snapshot. */
export function comfortLog(): ComfortLog {
  return engine.dayLog();
}