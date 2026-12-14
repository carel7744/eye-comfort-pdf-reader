# Lumen eye-comfort engine

How Lumen measures reading, schedules breaks, and what it deliberately does not
claim. Evidence notes and limits: `docs/EYE_CARE.md`.

## Architecture

Three layers, no duplicate timers.

| Layer | File | Responsibility |
| --- | --- | --- |
| Scheduling | `src/core/timing.ts` | `BreakScheduler` (deadline based, sleep safe, pause/resume/defer, stretch guard) and `FocusClock` |
| Measurement | `src/core/comfort.ts` | `ComfortEngine`: active reading, idle, away, continuous stretch, breaks, interruptions, per-day log |
| Presentation | `src/features/breaks.ts`, `src/features/comfort.ts`, `src/features/focus.ts` | Overlay and script, blink reminders, input tracking, persistence, warnings |

Both cores are pure: the caller passes `now` in. Every rule is unit-tested with
a fake clock (`tests/timing.test.ts`, `tests/comfort.test.ts`,
`tests/eyecare.test.ts`), so a throttled timer, a minimised window or a slept
laptop cannot distort the numbers.

## Reading time

Time counts as **active reading** only when all of these hold:

- a document is open, the window is visible and the app is focused;
- no break screen is up;
- there was real input (pointer, key, wheel, touch) within `comfortIdleSec`
  (default 60 s).

Input silence turns it into **idle**, and silence longer than
`max(2 x idle, 120 s)` becomes an **interruption**. A tick gap larger than 30 s
(sleep, hibernate, frozen tab) is always treated as away and never credited.
Break screens are not reading time, and a *skipped* break does not end the
continuous stretch: only a completed one does.

## Break scheduling

`BreakScheduler` works in *active reading seconds*, not wall-clock minutes.

- `breakIntervalMin` (default 20) gives a short break of `breakDurationSec` (20 s);
- every `longBreakEvery`-th break (default 3) is `longBreakMin` (5 min);
- optional pre-break warning `preBreakWarnSec` (default 60 s);
- `breaksPaused` freezes the work clock; the paused gap is neither work nor rest;
- `defer(seconds)` postpones a break that would land in the middle of an
  annotation (the break arrives as soon as the pointer settles);
- `stretchLimitMin` (default 45) upgrades an overdue break to the long one;
- a real absence at least as long as a break restarts the clock.

## Break screen

A timed script (`core/eyecare.ts`) instead of rotating text: far focus at about
6 m, then slow complete blinks, then near-far focus (fingertip at about 25 cm,
then far), then movement on long breaks. Each phase has its own countdown; the
overlay shows a large countdown, a progress ring, minimal text, a slow breathing
animation and an optional soft two-note chime. No flashing, no rapid motion, and
`reduceMotion` is respected. Skipping is available only when the reader allowed
it.

## Reading profiles

Five built-ins (standard, deep focus, eye comfort, long study session, night
reading) plus profiles saved from the current settings (`core/profiles.ts`).
A profile is a *patch of settings only*: switching one never touches the
document, the page position, annotations or history. Stored patches are
sanitised, so a saved profile can never change the language, highlight colours
or the comfort log.

## Persistence

All settings, including the profiles, the pause flag and today's comfort log,
are stored through the existing settings row in SQLite (`save_settings`), with
the same debounce-and-flush path as the rest of the settings. The log is written
at most every 20 s and on hide/close, and it is adopted on start-up only if it
belongs to the current day.

**Known trade-off:** the log lives inside the settings object instead of its own
table. A dedicated `comfort_days` table needs a Rust migration, which cannot be
built or tested in this environment; the settings row gives real SQLite
persistence today. Migrating it later only needs a read of the old key.

## Not implemented yet

Honest list, in the order the brief asked for them:

- dual-page mode and a reflow mode for text PDFs (layout work in `src/viewer/`);
- settings import/export to a file (needs a Tauri file dialog command);
- environmental reminders (glare, distance, humidity): Lumen has no sensors and
  will not invent measurements, so these stay educational text in the break
  script rather than fake numbers;
- a per-day history chart for comfort counters (only today is shown, in the
  stats panel).

## Verification status

- Unit tests written for scheduling, measurement, scripts and profiles.
- Pure logic re-checked in this environment with Node's type stripping (no
  network and no `node_modules`, so vitest and Playwright cannot run here).
- Windows lifecycle (minimise, sleep/wake, restart, installer) is **not**
  verified in this environment.