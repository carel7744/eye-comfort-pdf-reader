/** Focus session timer shown as a chip in the top bar (deadline-based, see core/timing.ts). */

import { t } from "../core/i18n";
import { on, state } from "../core/store";
import { FocusClock } from "../core/timing";
import { $, fmtClock } from "../core/utils";
import { toast } from "../ui/toast";
import { breakAfterFocus, isBreaking } from "./breaks";

const clock = new FocusClock(25 * 60);
let loop: number | undefined;
let pausedByBreak = false;

export function mountFocus(): void {
  const chip = $("focus-chip");
  chip.innerHTML = `
    <svg class="focus-chip__ring" viewBox="0 0 20 20" aria-hidden="true">
      <circle class="track" cx="10" cy="10" r="8"></circle>
      <circle class="prog" cx="10" cy="10" r="8" stroke-dasharray="50.3" stroke-dashoffset="0"></circle>
    </svg>
    <span id="focus-time">25:00</span>`;
  chip.addEventListener("click", () => toggle());
  chip.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    reset();
  });
  on("settings", () => {
    if (!clock.running && !pausedByBreak) reset();
  });
  on("doc", () => {
    chip.hidden = !state.doc;
  });
  window.clearInterval(loop);
  loop = window.setInterval(step, 250);
  reset();
}

function reset(): void {
  clock.reset();
  clock.setTotal(Math.max(1, state.settings.focusMinutes) * 60);
  pausedByBreak = false;
  paint();
}

function step(): void {
  const now = Date.now();
  // A mandatory break is not focus time: freeze the clock and resume after it.
  if (clock.running && isBreaking()) {
    clock.pause(now);
    pausedByBreak = true;
  } else if (pausedByBreak && !isBreaking()) {
    pausedByBreak = false;
    clock.start(now);
  }
  if (clock.completeIfDue(now)) {
    paint();
    toast(t("focusDone"), "success", 4200);
    breakAfterFocus();
    return;
  }
  if (clock.running) paint();
}

function paint(): void {
  const chip = $("focus-chip");
  const time = $("focus-time");
  const left = clock.remaining(Date.now());
  if (time) time.textContent = fmtClock(left);
  chip.dataset.running = String(clock.running || pausedByBreak);
  chip.setAttribute("aria-label", clock.running ? t("focusPause") : t("focusStart"));
  chip.title = `${t("focusMode")} · ${fmtClock(left)}`;
  const ring = chip.querySelector<SVGCircleElement>(".prog");
  if (ring) ring.setAttribute("stroke-dashoffset", String(50.3 * (1 - left / Math.max(1, clock.total))));
}

export function toggle(): void {
  const now = Date.now();
  if (clock.running || pausedByBreak) {
    clock.pause(now);
    pausedByBreak = false;
  } else {
    clock.start(now);
  }
  paint();
}

export function focusRunning(): boolean {
  return clock.running;
}

export function focusRemaining(): number {
  return clock.remaining(Date.now());
}
