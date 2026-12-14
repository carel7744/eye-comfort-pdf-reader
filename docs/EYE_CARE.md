# Eye care in Lumen

Lumen's break system is built on the advice clinicians most often give for
digital eye strain, and it is deliberately conservative about what it claims.
This page records what the app does, which sources it follows, and where the
evidence is thin.

## What the app does

1. **20-20-20 breaks.** Every 20 minutes of reading it covers the page for 20
   seconds and asks the reader to look at something about 6 m (20 ft) away.
   Both numbers are settings (`breakIntervalMin`, `breakDurationSec`).
2. **A scripted break, not a slideshow.** Each break is split into phases that
   add up exactly to its length: far focus, slow complete blinks, then a few
   near–far accommodation cycles (fingertip at ~25 cm, then far again). A long
   break adds movement. The phase label and its own countdown are on screen the
   whole time, so the guidance is paced by the clock rather than by a fixed
   rotation.
3. **A longer break every hour.** Every third break is a 5-minute break by
   default (`longBreakEvery`), i.e. one real pause per hour of reading.
4. **Blink reminders.** Between breaks, a small nudge every 5 minutes
   (`blinkNudge`, `blinkNudgeMin`) asks for slow, complete blinks.
5. **Stretch guard.** If 45 minutes pass without a completed break — for
   example the reader keeps skipping skippable breaks — the next break is
   upgraded to the long one (`stretchLimitMin`). The break overlay says so.
6. **Honest accounting.** Only time with a document open, the window visible
   and no break running counts as reading time. Sleeping, hiding the window or
   walking away never counts as work, and an absence at least as long as a
   break is treated as rest.

## Sources

- American Optometric Association, *Computer vision syndrome*: the 20-20-20
  rule (every 20 minutes, 20 seconds, 20 feet) as the standard ergonomic
  recommendation.
- Johnson S, Rosenfield M. *20-20-20 Rule: Are These Numbers Justified?*
  Optometry and Vision Science 2023;100(1):52–56.
  doi:10.1097/OPX.0000000000001971 — the numbers are a reasonable default, not
  a proven optimum; the duration and the blink behaviour matter.
- Talens-Estarelles C, Cerviño A, García-Lázaro S, Fogelton A, Sheppard A,
  Wolffsohn JS. *The effects of breaks on digital eye strain, dry eye and
  binocular vision: Testing the 20-20-20 rule.* Contact Lens and Anterior Eye
  2022. doi:10.1016/j.clae.2022.101744 — scheduled breaks measurably reduce
  symptoms, and short frequent breaks compare well with long rare ones.
- McMonnies CW. *The pervasive contributions of blink inefficiency to dry eye
  disease and computer vision syndromes.* Expert Review of Ophthalmology
  2024;20(1):41–54. doi:10.1080/17469899.2024.2407618 — incomplete blinking,
  not only break frequency, drives symptoms; hence the blink reminders.

## Limits

- Lumen is a reader with a break timer, not a medical device. It does not
  diagnose, treat or measure anything about the reader's eyes.
- The 20-20-20 numbers are a widely used default. Individual needs vary with
  screen, distance, prescription, dry-eye history and room lighting.
- The near–far cycles are a comfort exercise; they are not vision therapy.
- Persistent pain, headaches or blurred vision are reasons to see an
  optometrist, not to change a slider.