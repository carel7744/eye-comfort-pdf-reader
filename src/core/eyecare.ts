/**
 * Eye-care pacing as pure functions: the script a break follows and the blink
 * reminder clock.
 *
 * The baseline is the clinical advice this app follows, the 20-20-20 rule:
 * every 20 minutes, look at something about 6 m (20 ft) away for 20 seconds
 * (American Optometric Association). The published evidence says the numbers
 * are a reasonable default rather than a proven optimum — short breaks help,
 * and blink quality matters as much as distance — so the script also asks for
 * slow, complete blinks and a few near/far focus cycles, and the app offers
 * blink reminders and a longer break every hour. See `docs/EYE_CARE.md`.
 *
 * Nothing here touches the DOM or the wall clock; callers pass the time in, so
 * every rule below is unit-tested with a fake clock.
 */

export type EyePhaseKind = "far" | "blink" | "nearFar" | "move";

export interface EyePhase {
  kind: EyePhaseKind;
  /** Seconds from the start of the break. */
  startSec: number;
  seconds: number;
}

/** Share of the break each phase gets, in order. */
const SHORT_WEIGHTS: [EyePhaseKind, number][] = [
  ["far", 40],
  ["blink", 25],
  ["nearFar", 35],
];

const LONG_WEIGHTS: [EyePhaseKind, number][] = [
  ["far", 25],
  ["blink", 10],
  ["nearFar", 25],
  ["move", 40],
];

/**
 * Split a break into phases that sum exactly to its length.
 *
 * Whole seconds are handed out by largest remainder, so a 20-second break is
 * 8 s far / 5 s blink / 7 s near-far and no second is lost or invented.
 * Phases that would round down to zero are dropped rather than stretched.
 */
export function breakScript(totalSec: number, long: boolean): EyePhase[] {
  const total = Math.max(1, Math.round(totalSec));
  const weights = long ? LONG_WEIGHTS : SHORT_WEIGHTS;
  const sum = weights.reduce((acc, [, weight]) => acc + weight, 0);
  const parts = weights.map(([kind, weight]) => {
    const exact = (total * weight) / sum;
    return { kind, seconds: Math.floor(exact), remainder: exact - Math.floor(exact) };
  });
  let left = total - parts.reduce((acc, part) => acc + part.seconds, 0);
  const byRemainder = [...parts].sort((a, b) => b.remainder - a.remainder);
  for (let i = 0; left > 0; i += 1, left -= 1) byRemainder[i % byRemainder.length].seconds += 1;

  const phases: EyePhase[] = [];
  let at = 0;
  for (const part of parts) {
    if (part.seconds <= 0) continue;
    phases.push({ kind: part.kind, startSec: at, seconds: part.seconds });
    at += part.seconds;
  }
  return phases.length ? phases : [{ kind: "far", startSec: 0, seconds: total }];
}

/** The phase running `elapsedSec` into the break (clamped to the last one). */
export function phaseAt(script: EyePhase[], elapsedSec: number): EyePhase | null {
  if (!script.length) return null;
  const elapsed = Math.max(0, elapsedSec);
  for (const phase of script) {
    if (elapsed < phase.startSec + phase.seconds) return phase;
  }
  return script[script.length - 1];
}

/** Seconds left in the running phase. */
export function phaseLeft(phase: EyePhase, elapsedSec: number): number {
  return Math.max(0, Math.ceil(phase.startSec + phase.seconds - Math.max(0, elapsedSec)));
}

/**
 * Blink reminder clock.
 *
 * Blink rate drops during screen work and incomplete blinks are a leading
 * cause of dry, tired eyes, so the reader nudges a slow blink every few
 * minutes — outside breaks, and never twice for the same interval even after a
 * throttled or slept timer.
 */
export class BlinkPacer {
  private nextDue = 0;

  constructor(private readonly intervalSec: number) {}

  get interval(): number {
    return this.intervalSec;
  }

  /** True at most once per interval, and only while the reader is active. */
  due(now: number, active: boolean): boolean {
    if (!active || this.intervalSec <= 0) return false;
    if (this.nextDue === 0) {
      this.nextDue = now + this.intervalSec * 1000;
      return false;
    }
    if (now < this.nextDue) return false;
    this.nextDue = now + this.intervalSec * 1000;
    return true;
  }

  /** Push the next nudge out (after a break, or a manual acknowledgement). */
  defer(now: number): void {
    this.nextDue = this.intervalSec > 0 ? now + this.intervalSec * 1000 : 0;
  }

  /** Seconds until the next nudge (0 when the pacer is idle). */
  untilDue(now: number): number {
    if (this.nextDue === 0) return 0;
    return Math.max(0, Math.ceil((this.nextDue - now) / 1000));
  }

  reset(): void {
    this.nextDue = 0;
  }
}