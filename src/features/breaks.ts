/**
 * Reading Comfort Assistant.
 *
 * A work timer opens a full-screen break with a countdown, a slow breathing
 * guide and rotating suggestions (distance, blinking, shoulders, movement).
 * Breaks are deliberately not dismissible: the only way past the screen is to
 * let the countdown finish, which is what makes the reminder meaningful.
 */

import { t } from "../core/i18n";
import type { StringKey } from "../core/i18n";
import { on, state } from "../core/store";
import { $ } from "../core/utils";

const SHORT_STEPS: StringKey[] = ["breakStep1", "breakStep2", "breakStep3", "breakStep4"];
const LONG_STEPS: StringKey[] = ["breakStep1", "breakStep5", "breakStep6", "breakStep4", "breakStep2"];

let workTimer: number | undefined;
let tickTimer: number | undefined;
let stepTimer: number | undefined;
let breaking = false;
let cycle = 0;

export function isBreaking(): boolean {
  return breaking;
}

export function mountBreaks(): void {
  window.addEventListener("keydown", (event) => {
    if (breaking && (event.key === "Escape" || event.key === "Enter")) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, true);
  on("settings", () => schedule());
  on("doc", () => schedule());
  schedule();
}

export function schedule(): void {
  window.clearTimeout(workTimer);
  if (breaking) return;
  if (!state.settings.breaksEnabled || !state.doc) return;
  const minutes = Math.max(0.5, state.settings.breakIntervalMin);
  workTimer = window.setTimeout(() => startBreak(), minutes * 60_000);
}

export function startBreak(long?: boolean): void {
  if (breaking) return;
  const isLong = long ?? (state.settings.longBreakEvery > 0 && cycle > 0
    && cycle % state.settings.longBreakEvery === 0);
  breaking = true;
  window.clearTimeout(workTimer);

  const overlay = $("break");
  const seconds = isLong
    ? Math.max(30, Math.round(state.settings.longBreakMin * 60))
    : Math.max(5, Math.round(state.settings.breakDurationSec));

  $("break-eyebrow").textContent = t(isLong ? "breakEyebrowLong" : "breakEyebrow");
  $("break-title").textContent = t(isLong ? "breakTitleLong" : "breakTitle");
  $("break-note").textContent = `${t("breakWait")} ${t("breakNote")}`;
  $("break-unit").textContent = t("seconds");
  $("break-meta-left").textContent = `${t("breakLength")} · ${seconds}s`;
  $("break-meta-right").textContent = `${t("nextBreakIn")} ${Math.round(state.settings.breakIntervalMin)} ${t("minutes")}`;
  overlay.hidden = false;
  overlay.dataset.long = String(isLong);

  const ring = $("break-prog") as unknown as SVGCircleElement;
  const circumference = 615.75;
  ring.setAttribute("stroke-dasharray", String(circumference));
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

  let left = seconds;
  const total = seconds;
  $("break-count").textContent = String(left);
  window.clearInterval(tickTimer);
  tickTimer = window.setInterval(() => {
    left -= 1;
    $("break-count").textContent = String(Math.max(0, left));
    ring.setAttribute("stroke-dashoffset", String(circumference * (1 - left / total)));
    if (left <= 0) finishBreak();
  }, 1000);
}

function finishBreak(): void {
  window.clearInterval(tickTimer);
  window.clearInterval(stepTimer);
  breaking = false;
  cycle += 1;
  $("break").hidden = true;
  schedule();
}

/** Called by the focus timer when a session ends. */
export function breakAfterFocus(): void {
  if (state.settings.breaksEnabled) startBreak(true);
}

export function breakCycle(): number {
  return cycle;
}
