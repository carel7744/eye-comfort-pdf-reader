/**
 * Reading Comfort Assistant — DOM glue around `core/timing.ts`.
 *
 * A work clock opens a full-screen break with a countdown and a timed eye-care
 * script (far focus, slow blinks, near–far focus, movement — see
 * `core/eyecare.ts`). Between breaks a blink reminder may fire, and the break
 * button always shows how long until the next one. Breaks are mandatory unless
 * the user enabled "allow skipping breaks".
 *
 * All timing decisions live in `BreakScheduler` (pure, unit-tested). This file
 * only feeds it the wall clock a few times a second and paints the result, so
 * throttled timers or a sleeping laptop cannot distort break or work time.
 */

import { t } from "../core/i18n";
import type { StringKey } from "../core/i18n";
import { state } from "../core/store";
import { BlinkPacer, breakScript, phaseAt, phaseLeft } from "../core/eyecare";
import type { EyePhase, EyePhaseKind } from "../core/eyecare";
import { BreakScheduler } from "../core/timing";
import type { BreakSnapshot } from "../core/timing";
import { toast } from "../ui/toast";
import { $, fmtClock } from "../core/utils";

const PHASE_LABEL: Record<EyePhaseKind, StringKey> = {
  far: "eyePhaseFar",
  blink: "eyePhaseBlink",
  nearFar: "eyePhaseNearFar",
  move: "eyePhaseMove",
};
const CIRCUMFERENCE = 615.75;

const scheduler = new BreakScheduler(() => ({
  enabled: state.settings.breaksEnabled,
  intervalSec: state.settings.breakIntervalMin * 60,
  breakSec: state.settings.breakDurationSec,
  longBreakSec: state.settings.longBreakMin * 60,
  longEvery: state.settings.longBreakEvery,
  skippable: state.settings.breakSkippable,
  stretchLimitSec: state.settings.stretchLimitMin * 60,
}));

const blinkIntervalSec = (): number => Math.max(1, state.settings.blinkNudgeMin) * 60;

let loop: number | undefined;
let breaking = false;
let script: EyePhase[] = [];
let scriptTotal = 0;
let stepText = "";
let blinks = new BlinkPacer(blinkIntervalSec());
let blinkInterval = blinkIntervalSec();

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
  const wanted = blinkIntervalSec();
  if (wanted !== blinkInterval) {
    blinkInterval = wanted;
    blinks = new BlinkPacer(wanted);
  }
  const result = scheduler.tick(now, isActive());
  if (result.started) showBreak(result.started.long, result.started.seconds);
  if (result.finished) hideBreak();
  if (breaking) paint(now);
  else if (state.settings.blinkNudge && isActive() && blinks.due(now, true)) {
    toast(t("blinkNudgeToast"), "info", 2600);
  }
  paintCountdown(now);
}

/** Live "next eye break in …" label on the break button. */
function paintCountdown(now: number): void {
  const button = document.getElementById("break-now");
  if (!button) return;
  const snap = scheduler.snapshot(now);
  const label = !state.settings.breaksEnabled
    ? t("takeBreak")
    : snap.phase === "break"
      ? `${t("takeBreak")} · ${snap.breakLeftSec}s`
      : `${t("takeBreak")} · ${t("nextBreakIn")} ${fmtClock(snap.untilBreakSec)}`;
  if (button.getAttribute("title") === label) return;
  button.setAttribute("title", label);
  button.setAttribute("aria-label", label);
}

/** Take a break now (button, palette, end of a focus session). */
export function startBreak(long?: boolean): void {
  const started = scheduler.startNow(Date.now(), long);
  if (started) showBreak(started.long, started.seconds);
}

function showBreak(isLong: boolean, seconds: number): void {
  breaking = true;
  script = breakScript(seconds, isLong);
  scriptTotal = seconds;
  stepText = "";
  const overlay = $("break");
  $("break-eyebrow").textContent = t(isLong ? "breakEyebrowLong" : "breakEyebrow");
  $("break-title").textContent = t(isLong ? "breakTitleLong" : "breakTitle");
  $("break-note").textContent = `${t("breakWait")} ${t("breakNote")}`;
  $("break-unit").textContent = t("seconds");
  $("break-meta-left").textContent = `${t("breakLength")} · ${seconds}s`;
  const skip = $("break-skip");
  skip.textContent = t("breakSkip");
  skip.hidden = !state.settings.breakSkippable;
  overlay.hidden = false;
  overlay.dataset.long = String(isLong);

  const ring = $("break-prog") as unknown as SVGCircleElement;
  ring.setAttribute("stroke-dasharray", String(CIRCUMFERENCE));
  ring.setAttribute("stroke-dashoffset", "0");

  $("break-step").style.transition = "opacity 300ms ease";
  blinks.defer(Date.now());
  paint(Date.now());
}

function paint(now: number): void {
  const snap = scheduler.snapshot(now);
  $("break-count").textContent = String(snap.breakLeftSec);
  const total = Math.max(1, snap.breakTotalSec);
  $("break-prog").setAttribute("stroke-dashoffset", String(CIRCUMFERENCE * (1 - snap.breakLeftSec / total)));
  $("break-skip").hidden = !state.settings.breakSkippable;

  // The guidance follows the break's own script, so each phase gets exactly the
  // seconds it was planned for instead of a fixed rotation.
  const elapsed = Math.max(0, scriptTotal - snap.breakLeftSec);
  const phase = phaseAt(script, elapsed);
  if (phase) {
    const text = `${t(PHASE_LABEL[phase.kind])} · ${phaseLeft(phase, elapsed)}s`;
    if (text !== stepText) {
      stepText = text;
      $("break-step").textContent = text;
    }
  }
  const limit = state.settings.stretchLimitMin * 60;
  $("break-meta-right").textContent = limit > 0 && snap.stretchSec >= limit
    ? t("breakOverdue")
    : `${t("nextBreakIn")} ${Math.round(state.settings.breakIntervalMin)} ${t("minutes")}`;
}

function hideBreak(): void {
  breaking = false;
  $("break").hidden = true;
  blinks.defer(Date.now());
}

/** Called by the focus timer when a session ends. */
export function breakAfterFocus(): void {
  if (state.settings.breaksEnabled) startBreak(true);
}

export function breakCycle(): number {
  return scheduler.snapshot(Date.now()).completed;
}
