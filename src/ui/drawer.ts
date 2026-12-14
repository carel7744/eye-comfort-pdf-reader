/** Settings drawer: appearance, comfort, reading, focus and about. */

import { actions } from "../core/actions";
import { icon } from "../core/icons";
import { t } from "../core/i18n";
import type { StringKey } from "../core/i18n";
import { setUi, state, updateSettings } from "../core/store";
import { BUILTIN_PROFILES } from "../core/profiles";
import type { ReadingProfile } from "../core/profiles";
import { $, el } from "../core/utils";
import { THEMES, applyTheme } from "./theme";

const TABS: { id: string; label: StringKey }[] = [
  { id: "appearance", label: "appearance" },
  { id: "comfort", label: "comfort" },
  { id: "reading", label: "tabReading" },
  { id: "timer", label: "timer" },
  { id: "about", label: "about" },
];

export function mountDrawer(): void {
  const drawer = $("drawer");
  drawer.innerHTML = "";

  const head = el("div", { class: "drawer__head" });
  head.append(el("span", { class: "drawer__title", text: t("settings") }));
  const close = el("button", { class: "btn btn--icon btn--ghost", type: "button", title: t("close") });
  close.innerHTML = icon("x", 15);
  close.addEventListener("click", () => actions.closeSettings());
  head.append(close);

  const tabs = el("div", { class: "drawer__tabs", role: "tablist" });
  const bodies = new Map<string, HTMLElement>();
  for (const tab of TABS) {
    const node = el("button", { class: "tab", type: "button", role: "tab", "data-tab": tab.id, text: t(tab.label) });
    node.addEventListener("click", () => {
      setUi({ drawerTab: tab.id });
      render();
    });
    tabs.append(node);
    const body = el("div", { class: "drawer__body", role: "tabpanel" });
    bodies.set(tab.id, body);
  }

  drawer.append(head, tabs, ...bodies.values());
  drawer.dataset.bodies = "ready";

  const render = (): void => {
    tabs.querySelectorAll<HTMLElement>(".tab").forEach((node) => {
      node.setAttribute("aria-selected", String(node.dataset.tab === state.ui.drawerTab));
    });
    for (const [id, body] of bodies) {
      body.hidden = id !== state.ui.drawerTab;
      if (!body.hidden) {
        body.innerHTML = "";
        buildTab(id, body);
      }
    }
  };

  (drawer as HTMLElement & { rerender?: () => void }).rerender = render;
  drawer.addEventListener("transitionend", () => {
    if (drawer.dataset.open === "true") render();
  });
}

function buildTab(id: string, body: HTMLElement): void {
  switch (id) {
    case "appearance": buildAppearance(body); break;
    case "comfort": buildComfort(body); break;
    case "reading": buildReading(body); break;
    case "timer": buildTimer(body); break;
    case "about": buildAbout(body); break;
  }
}

function refresh(): void {
  const drawer = $("drawer") as HTMLElement & { rerender?: () => void };
  drawer.rerender?.();
}

function section(title: StringKey, ...children: (Node | string)[]): HTMLElement {
  const node = el("div", { class: "section" });
  node.append(el("div", { class: "section__head" }, el("span", { class: "section__title", text: t(title) })));
  node.append(...children.filter((child): child is Node => typeof child !== "string"));
  return node;
}

function slider(opts: {
  label: StringKey;
  min: number;
  max: number;
  step: number;
  value: number;
  format: (value: number) => string;
  onInput: (value: number) => void;
}): HTMLElement {
  const wrap = el("div", { class: "control" });
  const value = el("span", { class: "control__value", text: opts.format(opts.value) });
  const label = el("div", { class: "control__label" }, el("span", { text: t(opts.label) }), value);
  const input = el("input", { type: "range", min: String(opts.min), max: String(opts.max), step: String(opts.step) });
  input.value = String(opts.value);
  input.addEventListener("input", () => {
    const next = Number(input.value);
    value.textContent = opts.format(next);
    opts.onInput(next);
  });
  wrap.append(label, input);
  return wrap;
}

function switchRow(label: StringKey, checked: boolean, onChange: (value: boolean) => void): HTMLElement {
  const wrap = el("div", { class: "control control--inline" });
  const button = el("button", { class: "switch", type: "button", role: "switch", "aria-checked": String(checked) });
  button.addEventListener("click", () => {
    const next = button.getAttribute("aria-checked") !== "true";
    button.setAttribute("aria-checked", String(next));
    onChange(next);
  });
  wrap.append(el("span", { class: "control__label", text: t(label) }), button);
  return wrap;
}

function numberField(label: StringKey, value: number, min: number, max: number, step: number, onChange: (value: number) => void): HTMLElement {
  const wrap = el("div", { class: "control control--inline" });
  const input = el("input", { class: "num", type: "number", min: String(min), max: String(max), step: String(step) });
  input.value = String(value);
  input.addEventListener("change", () => {
    const next = Math.min(max, Math.max(min, Number(input.value) || min));
    input.value = String(next);
    onChange(next);
  });
  wrap.append(el("span", { class: "control__label", text: t(label) }), input);
  return wrap;
}

/* ---------------- tabs ---------------- */

function buildAppearance(body: HTMLElement): void {
  const grid = el("div", { class: "themes" });
  for (const theme of THEMES) {
    const swatch = el("button", { class: "theme-swatch", type: "button", "aria-pressed": String(state.settings.theme === theme.id) });
    const preview = el("div", { class: "theme-swatch__preview" });
    preview.style.background = theme.preview.bg;
    preview.style.color = theme.preview.text;
    preview.textContent = "Aa";
    preview.style.border = `1px solid ${theme.preview.panel}`;
    swatch.append(preview, el("span", { class: "theme-swatch__name", text: t(theme.name) }));
    swatch.addEventListener("click", () => {
      actions.setTheme(theme.id);
      refresh();
    });
    grid.append(swatch);
  }
  body.append(section("theme", grid));

  const lang = el("div", { class: "control control--inline" });
  const langBtn = el("button", { class: "btn btn--outline", type: "button", text: state.settings.lang === "fa" ? "English" : "فارسی" });
  langBtn.addEventListener("click", () => actions.toggleLang());
  lang.append(el("span", { class: "control__label", text: t("language") }), langBtn);
  body.append(section("language", lang));

  body.append(section(
    "appearance",
    switchRow("reduceMotion", state.settings.reduceMotion, (value) => updateSettings({ reduceMotion: value })),
    switchRow("pageTransitions", state.settings.pageTransitions, (value) => updateSettings({ pageTransitions: value })),
  ));
}

function buildComfort(body: HTMLElement): void {
  body.append(section(
    "comfort",
    slider({
      label: "brightness", min: 50, max: 120, step: 1, value: state.settings.brightness,
      format: (value) => `${Math.round(value)}%`,
      onInput: (value) => updateSettings({ brightness: value }),
    }),
    slider({
      label: "warmth", min: 0, max: 80, step: 1, value: state.settings.warmth,
      format: (value) => `${Math.round(value)}%`,
      onInput: (value) => updateSettings({ warmth: value }),
    }),
    slider({
      label: "contrast", min: 60, max: 130, step: 1, value: state.settings.contrast,
      format: (value) => `${Math.round(value)}%`,
      onInput: (value) => updateSettings({ contrast: value }),
    }),
    switchRow("grayscale", state.settings.grayscale, (value) => updateSettings({ grayscale: value })),
    switchRow("pageInvert", state.settings.pageInvert > 0, (value) => updateSettings({ pageInvert: value ? 100 : 0 })),
    el("p", { class: "hint", text: t("filterNote") }),
    el("p", { class: "hint", text: t("pageInvertHint") }),
  ));

  const colors = el("div", { class: "row row--wrap" });
  const colorInput = (key: "customBg" | "customText" | "customAccent", label: StringKey): HTMLElement => {
    const wrap = el("label", { class: "control" });
    const input = el("input", { type: "color", "aria-label": t(label) });
    input.value = state.settings[key];
    input.addEventListener("input", () => {
      updateSettings({ [key]: input.value, theme: "custom" } as Partial<import("../core/types").Settings>);
      applyTheme(state.settings);
    });
    wrap.append(el("span", { class: "control__value", text: t(label) }), input);
    return wrap;
  };
  colors.append(colorInput("customBg", "background"), colorInput("customText", "textColor"), colorInput("customAccent", "accent"));
  body.append(section("customColors", colors, el("p", { class: "hint", text: t("uiOnlyNote") })));

  const reset = el("button", { class: "btn btn--outline btn--wide", type: "button", text: t("focusReset") });
  reset.addEventListener("click", () => {
    updateSettings({ brightness: 100, warmth: 8, contrast: 100, grayscale: false, pageInvert: 0 });
    refresh();
  });
  body.append(reset);
}

function buildReading(body: HTMLElement): void {
  body.append(section(
    "tabReading",
    slider({
      label: "readingWidth", min: 50, max: 100, step: 5, value: state.settings.readingWidth,
      format: (value) => `${Math.round(value)}%`,
      onInput: (value) => updateSettings({ readingWidth: value }),
    }),
    slider({
      label: "pageGap", min: 0, max: 64, step: 4, value: state.settings.pageGap,
      format: (value) => `${Math.round(value)}px`,
      onInput: (value) => updateSettings({ pageGap: value }),
    }),
    el("p", { class: "hint", text: t("uiOnlyNote") }),
  ));

  const zoomRow = el("div", { class: "row" });
  const fitWidth = el("button", { class: "btn btn--outline", type: "button", text: t("fitWidth") });
  fitWidth.addEventListener("click", () => actions.setZoom("width"));
  const fitPage = el("button", { class: "btn btn--outline", type: "button", text: t("fitPage") });
  fitPage.addEventListener("click", () => actions.setZoom("page"));
  zoomRow.append(fitWidth, fitPage);
  body.append(section("viewMode", zoomRow));
}

function buildTimer(body: HTMLElement): void {
  const profileRow = el("div", { class: "control control--inline" });
  const profileSelect = el("select", { "aria-label": t("profiles") });
  const profiles: ReadingProfile[] = [...BUILTIN_PROFILES, ...(state.settings.customProfiles as ReadingProfile[])];
  for (const profile of profiles) {
    const option = el("option", { value: profile.id, text: profile.nameKey ? t(profile.nameKey) : (profile.name ?? profile.id) });
    if (profile.id === state.settings.profile) option.selected = true;
    profileSelect.append(option);
  }
  profileSelect.addEventListener("change", () => actions.setProfile(profileSelect.value));
  const saveProfile = el("button", { class: "btn btn--outline btn--sm", type: "button", text: t("saveProfile") });
  saveProfile.addEventListener("click", () => {
    actions.saveProfile(`${t("profiles")} ${state.settings.customProfiles.length + 1}`);
  });
  profileRow.append(el("span", { class: "control__label", text: t("profiles") }), profileSelect);
  const restore = el("button", { class: "btn btn--outline btn--sm", type: "button", text: t("restoreDefaults") });
  restore.addEventListener("click", () => actions.restoreDefaults());

  body.append(section(
    "timer",
    profileRow,
    el("div", { class: "row" }, saveProfile, restore),
    switchRow("breaksEnabled", state.settings.breaksEnabled, (value) => updateSettings({ breaksEnabled: value })),
    switchRow("breaksPaused", state.settings.breaksPaused, (value) => updateSettings({ breaksPaused: value })),
    numberField("breakInterval", state.settings.breakIntervalMin, 1, 180, 1, (value) => updateSettings({ breakIntervalMin: value })),
    numberField("breakLength", state.settings.breakDurationSec, 5, 600, 5, (value) => updateSettings({ breakDurationSec: value })),
    numberField("preBreakWarn", state.settings.preBreakWarnSec, 0, 300, 10, (value) => updateSettings({ preBreakWarnSec: value })),
    switchRow("breakSound", state.settings.breakSound, (value) => updateSettings({ breakSound: value })),
    switchRow("blinkNudgeLabel", state.settings.blinkNudge, (value) => updateSettings({ blinkNudge: value })),
    numberField("blinkNudgeEvery", state.settings.blinkNudgeMin, 1, 60, 1, (value) => updateSettings({ blinkNudgeMin: value })),
    switchRow("breakSkippable", state.settings.breakSkippable, (value) => updateSettings({ breakSkippable: value })),
    numberField("longBreak", state.settings.longBreakMin, 1, 60, 1, (value) => updateSettings({ longBreakMin: value })),
    numberField("longBreakEvery", state.settings.longBreakEvery, 2, 12, 1, (value) => updateSettings({ longBreakEvery: value })),
    numberField("stretchLimit", state.settings.stretchLimitMin, 10, 240, 5, (value) => updateSettings({ stretchLimitMin: value })),
    numberField("comfortIdle", state.settings.comfortIdleSec, 15, 600, 5, (value) => updateSettings({ comfortIdleSec: value })),
    numberField("focusLength", state.settings.focusMinutes, 5, 180, 5, (value) => updateSettings({ focusMinutes: value })),
    el("p", { class: "hint", text: t("breakNote") }),
  ));

  const ambientRow = el("div", { class: "control control--inline" });
  const select = el("select", { "aria-label": t("ambient") });
  for (const [value, label] of [["off", "ambientOff"], ["brown", "ambientBrown"], ["rain", "ambientRain"]] as const) {
    const option = el("option", { value, text: t(label) });
    select.append(option);
  }
  select.value = state.settings.ambient;
  select.addEventListener("change", () => updateSettings({ ambient: select.value }));
  ambientRow.append(el("span", { class: "control__label", text: t("ambient") }), select);
  body.append(section("ambient", ambientRow, slider({
    label: "volume", min: 0, max: 100, step: 5, value: Math.round(state.settings.ambientVolume * 100),
    format: (value) => `${Math.round(value)}%`,
    onInput: (value) => updateSettings({ ambientVolume: value / 100 }),
  }), el("p", { class: "hint", text: t("ambientNote") })));

  const breakNow = el("button", { class: "btn btn--primary btn--wide", type: "button", text: t("takeBreak") });
  breakNow.addEventListener("click", () => actions.startBreak());
  body.append(breakNow);
}

function buildAbout(body: HTMLElement): void {
  const rows = el("div", { class: "stack" });
  const line = (label: StringKey, value: string): void => {
    const node = el("div", { class: "control control--inline" });
    node.append(
      el("span", { class: "control__label", text: t(label) }),
      el("span", { class: "control__value", text: value }),
    );
    rows.append(node);
  };
  line("version", state.appInfo.version || "—");
  line("dataFolder", state.appInfo.dataDir || "—");
  rows.append(el("p", { class: "hint", text: state.appInfo.database || "" }));
  body.append(section("about", rows));

  const note = el("p", { class: "hint", text: t("breakNote") });
  body.append(note);

}

export function openDrawer(tab?: string): void {
  if (tab) setUi({ drawerTab: tab });
  setUi({ drawer: true });
  const drawer = $("drawer");
  drawer.dataset.open = "true";
  refresh();
}

export function closeDrawer(): void {
  setUi({ drawer: false });
  const drawer = $("drawer");
  drawer.dataset.open = "false";
}
