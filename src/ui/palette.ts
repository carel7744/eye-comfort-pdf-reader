/** Command palette (Ctrl/Cmd + K). */

import { actions } from "../core/actions";
import { icon } from "../core/icons";
import type { IconName } from "../core/icons";
import { t } from "../core/i18n";
import type { StringKey } from "../core/i18n";
import { $, el } from "../core/utils";

interface Command {
  id: string;
  label: StringKey;
  icon: IconName;
  hint?: string;
  run: () => void;
}

let commands: Command[] = [];
let filtered: Command[] = [];
let index = 0;

function buildCommands(): Command[] {
  return [
    { id: "open", label: "cmdOpen", icon: "book", hint: "Ctrl O", run: () => actions.openPdf() },
    { id: "search", label: "cmdSearch", icon: "search", hint: "Ctrl F", run: () => actions.find("") },
    { id: "searchall", label: "cmdSearchAll", icon: "library", run: () => actions.setPanel("library") },
    { id: "theme", label: "cmdTheme", icon: "sun", run: () => actions.cycleTheme() },
    { id: "focus", label: "cmdFocus", icon: "target", hint: "F", run: () => actions.toggleFocusMode() },
    { id: "annotate", label: "cmdAnnotate", icon: "pen", hint: "A", run: () => actions.setTool("pen") },
    { id: "break", label: "cmdBreak", icon: "leaf", run: () => actions.startBreak() },
    { id: "settings", label: "cmdSettings", icon: "sliders", run: () => actions.openSettings() },
    { id: "shortcuts", label: "cmdShortcuts", icon: "keyboard", hint: "?", run: () => actions.showShortcuts() },
    { id: "lang", label: "cmdLanguage", icon: "globe", run: () => actions.toggleLang() },
    { id: "exportmd", label: "cmdExportMd", icon: "download", run: () => actions.exportMarkdown() },
    { id: "exportpdf", label: "cmdExportPdf", icon: "download", run: () => actions.exportPdf() },
    { id: "bookmark", label: "cmdBookmark", icon: "bookmark", hint: "B", run: () => actions.toggleBookmark() },
    { id: "stats", label: "cmdStats", icon: "chart", run: () => actions.setPanel("stats") },
    { id: "library", label: "cmdLibrary", icon: "library", run: () => actions.setPanel("library") },
  ];
}

export function mountPalette(): void {
  const overlay = $("palette");
  const input = $("palette-input") as HTMLInputElement;
  const list = $("palette-list");

  input.addEventListener("input", () => {
    filter(input.value);
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      index = Math.min(filtered.length - 1, index + 1);
      paint();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      index = Math.max(0, index - 1);
      paint();
    } else if (event.key === "Enter") {
      event.preventDefault();
      run(filtered[index]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      close();
    }
  });
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) close();
  });
}

function filter(query: string): void {
  const needle = query.trim().toLowerCase();
  filtered = needle
    ? commands.filter((command) => t(command.label).toLowerCase().includes(needle))
    : commands;
  index = 0;
  paint();
}

function paint(): void {
  const list = $("palette-list");
  list.innerHTML = "";
  if (!filtered.length) {
    list.append(el("p", { class: "empty", text: t("paletteEmpty") }));
    return;
  }
  filtered.forEach((command, position) => {
    const node = el("button", { class: "palette__item", type: "button", role: "option" });
    node.setAttribute("aria-selected", String(position === index));
    node.innerHTML = `<span style="display:flex;color:var(--text-faint)">${icon(command.icon, 16)}</span>`;
    node.append(el("span", { text: t(command.label) }));
    if (command.hint) node.append(el("kbd", { text: command.hint }));
    node.addEventListener("click", () => run(command));
    node.addEventListener("pointermove", () => {
      index = position;
      list.querySelectorAll(".palette__item").forEach((item, i) =>
        item.setAttribute("aria-selected", String(i === position)));
    });
    list.append(node);
  });
}

function run(command: Command | undefined): void {
  if (!command) return;
  close();
  command.run();
}

export function openPalette(): void {
  commands = buildCommands();
  filtered = commands;
  index = 0;
  const overlay = $("palette");
  overlay.hidden = false;
  const input = $("palette-input") as HTMLInputElement;
  input.value = "";
  input.placeholder = t("palettePlaceholder");
  paint();
  window.setTimeout(() => input.focus(), 10);
}

function close(): void {
  $("palette").hidden = true;
}

export function paletteOpen(): boolean {
  return !$("palette").hidden;
}
