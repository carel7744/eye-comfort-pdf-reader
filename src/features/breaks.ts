/**
 * Reading Comfort Assistant — DOM glue around `core/timing.ts`.
 *
 * A work clock opens a full-screen break with a countdown, a slow breathing
 * guide and rotating suggestions (distance, blinking, shoulders, movement).
 * Breaks are mandatory unless the user enabled "allow skipping breaks".
 *
 * All timing decisions live in `BreakScheduler` (pure, unit-tested). This file
 * only feeds it the wall clock a few times a second and paints the result, so
 * throttled timers or a sleeping laptop cannot distort break or work time.
 */

import { t } from "../core/i18n";
import type { StringKey } from "../core/i18n";
import { state } from "../core/store";
import { BreakScheduler } from "../core/timing";
import type { BreakSnapshot } from "../core/timing";
import { $ } from "../core/utils";

const SHORT_STEPS: StringKey[] = ["breakStep1", "breakStep2", "breakStep3", "breakStep4"];
const LONG_STEPS: StringKey[] = ["breakStep1", "breakStep5", "breakStep6", "breakStep4", "breakStep2"];
const CIRCUMFERENCE = 615.75;

const scheduler = new BreakScheduler(() => ({
  enabled: state.settings.breaksEnabled,
  intervalSec: state.settings.breakIntervalMin * 60,
  breakSec: state.settings.breakDurationSec,
  longBreakSec: state.settings.longBreakMin * 60,
  longEvery: state.settings.longBreakEvery,
  skippable: state.settings.breakSkippable,
}));

let loop: number | undefined;
let stepTimer: number | undefined;
let breaking = false;

export function isBreaking(): boolean {
  return breaking;
}

/** Test/diagnostic view of the scheduler. */
export function breakSnapshot(): BreakSnapshot {
  return scheduler.snapshot(Date.now());
}

export function mountBreaks(): void {
  window.addEventListener("keydown", (event) => {
    if (breaking && (event.key === "Escape" || event.key === "Enter")) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, true);
  $("break-skip").addEventListener("click", () => {
    if (scheduler.skip()) hideBreak();
  });
  document.addEventListener("visibilitychange", () => step());
  window.clearInterval(loop);
  loop = window.setInterval(step, 250);
  scheduler.tick(Date.now(), false);
}

function isActive(): boolean {
  return state.doc !== null && document.visibilityState === "visible";
}

function step(): void {
  const now = Date.now();
  const result = scheduler.tick(now, isActive());
  if (result.started) showBreak(result.started.long, result.started.seconds);
  if (result.finished) hideBreak();
  if (breaking) paint(now);
}

/** Take a break now (button, palette, end of a focus session). */
export function startBreak(long?: boolean): void {
  const started = scheduler.startNow(Date.now(), long);
  if (started) showBreak(started.long, started.seconds);
}

function showBreak(isLong: boolean, seconds: number): void {
  breaking = true;
  const overlay = $("break");
  $("break-eyebrow").textContent = t(isLong ? "breakEyebrowLong" : "breakEyebrow");
  $("break-title").textContent = t(isLong ? "breakTitleLong" : "breakTitle");
  $("break-note").textContent = `${t("breakWait")} ${t("breakNote")}`;
  $("break-unit").textContent = t("seconds");
  $("break-meta-left").textContent = `${t("breakLength")} · ${seconds}s`;
  $("break-meta-right").textContent = `${t("nextBreakIn")} ${Math.round(state.settings.breakIntervalMin)} ${t("minutes")}`;
  const skip = $("break-skip");
  skip.textContent = t("breakSkip");
  skip.hidden = !state.settings.breakSkippable;
  overlay.hidden = false;
  overlay.dataset.long = String(isLong);

  const ring = $("break-prog") as unknown as SVGCircleElement;
  ring.setAttribute("stroke-dasharray", String(CIRCUMFERENCE));
  ring.setAttribute("stroke-dashoffset", "0");

  const steps = isLong ? LONG_STEPS : SHORT_STEPS;
  let stepIndex = 0;
  const stepNode = $("break-step");
  stepNode.textContent = t(steps[0]);
  stepNode.style.transition = "opacity 400ms ease";
  window.clearInterval(stepTimer);
  stepTimer = window.setInterval(() => {
    stepIndex = (stepIndex + 1) % steps.length;
    stepNode.style.opacity = "0";
    window.setTimeout(() => {
      stepNode.textContent = t(steps[stepIndex]);
      stepNode.style.opacity = "1";
    }, 380);
  }, 6500);
  paint(Date.now());
}

function paint(now: number): void {
  const snap = scheduler.snapshot(now);
  $("break-count").textContent = String(snap.breakLeftSec);
  const total = Math.max(1, snap.breakTotalSec);
  $("break-prog").setAttribute("stroke-dashoffset", String(CIRCUMFERENCE * (1 - snap.breakLeftSec / total)));
  $("break-skip").hidden = !state.settings.breakSkippable;
}

function hideBreak(): void {
  window.clearInterval(stepTimer);
  breaking = false;
  $("break").hidden = true;
}

/** Called by the focus timer when a session ends. */
export function breakAfterFocus(): void {
  if (state.settings.breaksEnabled) startBreak(true);
}

export function breakCycle(): number {
  return scheduler.snapshot(Date.now()).completed;
}
