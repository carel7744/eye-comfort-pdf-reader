/** Applies theme tokens and page-level visual settings. */

import type { Settings } from "../core/types";
import type { StringKey } from "../core/i18n";

export interface ThemeDef {
  id: string;
  name: StringKey;
  preview: { bg: string; panel: string; text: string; accent: string };
}

export const THEMES: ThemeDef[] = [
  { id: "warm-dark", name: "themeWarmDark", preview: { bg: "#191512", panel: "#262119", text: "#ece3d5", accent: "#c9a877" } },
  { id: "deep-dark", name: "themeDeepDark", preview: { bg: "#0e1114", panel: "#1b2025", text: "#d8dee4", accent: "#8fb4c9" } },
  { id: "sepia", name: "themeSepia", preview: { bg: "#e9ddc8", panel: "#f6eedd", text: "#3b3225", accent: "#9a6f3d" } },
  { id: "warm-light", name: "themeWarmLight", preview: { bg: "#f3eee5", panel: "#fffdf8", text: "#2e2a24", accent: "#8a6a3f" } },
  { id: "natural", name: "themeNatural", preview: { bg: "#eaeee4", panel: "#f7f9f3", text: "#2a2f28", accent: "#5f7a5f" } },
  { id: "custom", name: "themeCustom", preview: { bg: "#14161a", panel: "#1d2024", text: "#e8e2d6", accent: "#8ab4a0" } },
];

export const THEME_ORDER = THEMES.map((theme) => theme.id);

export function applyTheme(settings: Settings): void {
  const root = document.documentElement;
  root.dataset.theme = settings.theme;
  root.style.setProperty("--custom-bg", settings.customBg);
  root.style.setProperty("--custom-text", settings.customText);
  root.style.setProperty("--custom-accent", settings.customAccent);
  root.style.setProperty("--page-gap", `${settings.pageGap}px`);
  document.body.dataset.reduceMotion = String(settings.reduceMotion);
  const viewport = document.getElementById("viewport");
  viewport?.style.setProperty("scroll-behavior", settings.pageTransitions && !settings.reduceMotion ? "smooth" : "auto");
}

export function themeName(id: string): StringKey {
  return (THEMES.find((theme) => theme.id === id)?.name ?? "themeWarmDark") as StringKey;
}
