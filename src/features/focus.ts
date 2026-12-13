/** Focus session timer shown as a chip in the top bar. */

import { t } from "../core/i18n";
import { on, state } from "../core/store";
import { $, fmtClock } from "../core/utils";
import { toast } from "../ui/toast";
import { breakAfterFocus } from "./breaks";

let left = 25 * 60;
let timer: number | undefined;
let total = 25 * 60;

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
    if (!timer) reset();
  });
  on("doc", () => {
    chip.hidden = !state.doc;
  });
  reset();
}

function reset(): void {
  window.clearInterval(timer);
  timer = undefined;
  total = Math.max(1, state.settings.focusMinutes) * 60;
  left = total;
  paint();
}

function paint(): void {
  const chip = $("focus-chip");
  const time = $("focus-time");
  if (time) time.textContent = fmtClock(left);
  chip.dataset.running = String(timer !== undefined);
  chip.setAttribute("aria-label", timer ? t("focusPause") : t("focusStart"));
  chip.title = `${t("focusMode")} · ${fmtClock(left)}`;
  const ring = chip.querySelector<SVGCircleElement>(".prog");
  if (ring) ring.setAttribute("stroke-dashoffset", String(50.3 * (1 - left / total)));
}

export function toggle(): void {
  if (timer) {
    window.clearInterval(timer);
    timer = undefined;
    paint();
    return;
  }
  if (left <= 0) left = total;
  timer = window.setInterval(() => {
    left -= 1;
    if (left <= 0) {
      left = 0;
      window.clearInterval(timer);
      timer = undefined;
      paint();
      toast(t("focusDone"), "success", 4200);
      breakAfterFocus();
      return;
    }
    paint();
  }, 1000);
  paint();
}

export function focusRunning(): boolean {
  return timer !== undefined;
}

export function focusRemaining(): number {
  return left;
}
