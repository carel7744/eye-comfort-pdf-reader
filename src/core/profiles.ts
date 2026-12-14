/**
 * Reading profiles: named groups of settings for a kind of study session.
 *
 * A profile is only a patch of the existing settings — it never touches the
 * document, the page position, annotations or the reading history, so switching
 * one mid-read is safe and instant.
 *
 * The built-in profiles follow the same evidence as the break engine (see
 * docs/EYE_CARE.md): shorter stretches and more warmth for comfort, longer
 * stretches only when the reader explicitly asks for deep focus. None of them
 * disable breaks entirely, and none promise to prevent eye damage.
 */

import type { Settings } from "./types";
import type { StringKey } from "./i18n";

export interface ReadingProfile {
  id: string;
  /** Built-in profiles are translated; custom ones carry a name. */
  nameKey?: StringKey;
  name?: string;
  patch: Partial<Settings>;
}

/** Settings a profile is allowed to change. */
const PROFILE_KEYS: (keyof Settings)[] = [
  "theme", "brightness", "warmth", "contrast", "grayscale", "pageInvert",
  "readingWidth", "pageGap", "viewMode", "pageTransitions", "reduceMotion",
  "breaksEnabled", "breakIntervalMin", "breakDurationSec", "breakSkippable",
  "longBreakMin", "longBreakEvery", "blinkNudge", "blinkNudgeMin",
  "stretchLimitMin", "focusMinutes",
];

export const BUILTIN_PROFILES: ReadingProfile[] = [
  {
    id: "standard",
    nameKey: "profileStandard",
    patch: {
      theme: "warm-dark", brightness: 88, warmth: 14, contrast: 100, grayscale: false, pageInvert: 0,
      readingWidth: 100, pageGap: 24, pageTransitions: true, reduceMotion: false,
      breaksEnabled: true, breakIntervalMin: 20, breakDurationSec: 20, breakSkippable: false,
      longBreakMin: 5, longBreakEvery: 3, blinkNudge: true, blinkNudgeMin: 5,
      stretchLimitMin: 45, focusMinutes: 25,
    },
  },
  {
    id: "deep-focus",
    nameKey: "profileDeepFocus",
    patch: {
      theme: "deep-dark", brightness: 82, warmth: 20, contrast: 100, readingWidth: 85, pageGap: 20,
      pageTransitions: false, breaksEnabled: true, breakIntervalMin: 25, breakDurationSec: 30,
      longBreakMin: 6, longBreakEvery: 2, blinkNudge: true, blinkNudgeMin: 6,
      stretchLimitMin: 50, focusMinutes: 50,
    },
  },
  {
    id: "eye-comfort",
    nameKey: "profileEyeComfort",
    patch: {
      theme: "warm-dark", brightness: 78, warmth: 30, contrast: 96, grayscale: false,
      readingWidth: 90, pageGap: 28, pageTransitions: false, breaksEnabled: true,
      breakIntervalMin: 15, breakDurationSec: 20, longBreakMin: 5, longBreakEvery: 3,
      blinkNudge: true, blinkNudgeMin: 4, stretchLimitMin: 30, focusMinutes: 20,
    },
  },
  {
    id: "long-study",
    nameKey: "profileLongStudy",
    patch: {
      theme: "warm-dark", brightness: 85, warmth: 18, contrast: 100, readingWidth: 95,
      pageGap: 24, breaksEnabled: true, breakIntervalMin: 20, breakDurationSec: 20,
      longBreakMin: 8, longBreakEvery: 3, blinkNudge: true, blinkNudgeMin: 5,
      stretchLimitMin: 40, focusMinutes: 45,
    },
  },
  {
    id: "night",
    nameKey: "profileNight",
    patch: {
      theme: "warm-dark", brightness: 62, warmth: 45, contrast: 94, grayscale: false, pageInvert: 0,
      readingWidth: 90, pageGap: 24, pageTransitions: false, breaksEnabled: true,
      breakIntervalMin: 20, breakDurationSec: 20, longBreakMin: 5, longBreakEvery: 3,
      blinkNudge: true, blinkNudgeMin: 5, stretchLimitMin: 40, focusMinutes: 25,
    },
  },
];

export function profileById(id: string, custom: ReadingProfile[] = []): ReadingProfile | null {
  return BUILTIN_PROFILES.find((profile) => profile.id === id)
    ?? custom.find((profile) => profile.id === id)
    ?? null;
}

/** Only the allowed keys of a patch, so a stored profile can never smuggle in
 *  unrelated settings (language, highlight colours, the comfort log…). */
export function sanitizePatch(patch: Partial<Settings>): Partial<Settings> {
  const clean: Record<string, unknown> = {};
  for (const key of PROFILE_KEYS) {
    if (key in patch) clean[key as string] = patch[key];
  }
  return clean as Partial<Settings>;
}

/**
 * Apply a profile to the current settings. Everything the profile does not
 * mention is kept as it is, and nothing outside `Settings` is touched.
 */
export function applyProfile(current: Settings, profile: ReadingProfile): Settings {
  return { ...current, ...sanitizePatch(profile.patch) };
}

/** The built-in profile whose patch matches the current settings, if any. */
export function matchProfile(current: Settings, custom: ReadingProfile[] = []): string | null {
  for (const profile of [...BUILTIN_PROFILES, ...custom]) {
    const patch = sanitizePatch(profile.patch);
    const same = Object.entries(patch).every(([key, value]) => current[key as keyof Settings] === value);
    if (same && Object.keys(patch).length) return profile.id;
  }
  return null;
}

/** A new custom profile from the current settings, under the given name. */
export function profileFromSettings(id: string, name: string, current: Settings): ReadingProfile {
  const patch: Record<string, unknown> = {};
  for (const key of PROFILE_KEYS) patch[key as string] = current[key];
  return { id, name, patch: patch as Partial<Settings> };
}