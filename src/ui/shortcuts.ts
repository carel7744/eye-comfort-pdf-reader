/** Keyboard shortcut reference modal. */

import { icon } from "../core/icons";
import { t } from "../core/i18n";
import type { StringKey } from "../core/i18n";
import { $, el } from "../core/utils";

const ROWS: { keys: string[]; label: StringKey }[] = [
  { keys: ["Ctrl", "O"], label: "cmdOpen" },
  { keys: ["Ctrl", "F"], label: "cmdSearch" },
  { keys: ["Ctrl", "K"], label: "cmdSearchAll" },
  { keys: ["←", "→", "PgUp", "PgDn"], label: "next" },
  { keys: ["+", "−"], label: "zoomIn" },
  { keys: ["0"], label: "fitWidth" },
  { keys: ["B"], label: "cmdBookmark" },
  { keys: ["A"], label: "cmdAnnotate" },
  { keys: ["P"], label: "pen" },
  { keys: ["H"], label: "highlighter" },
  { keys: ["E"], label: "eraser" },
  { keys: ["Ctrl", "Z"], label: "undo" },
  { keys: ["Ctrl", "Shift", "Z"], label: "redo" },
  { keys: ["F"], label: "cmdFocus" },
  { keys: ["Ctrl", "P"], label: "exportPdf" },
  { keys: ["?"], label: "cmdShortcuts" },
  { keys: ["Esc"], label: "close" },
];

export function mountShortcuts(): void {
  const list = $("shortcuts-list");
  list.innerHTML = "";
  for (const row of ROWS) {
    list.append(el("span", { class: "keys__label", text: t(row.label) }));
    const combo = el("span", { class: "keys__combo" });
    for (const key of row.keys) combo.append(el("kbd", { text: key }));
    list.append(combo);
  }
  const modal = $("shortcuts");
  const close = (): void => { modal.hidden = true; };
  modal.addEventListener("click", (event) => {
    if (event.target === modal) close();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !modal.hidden) {
      event.preventDefault();
      close();
    }
  });
  const title = $("shortcuts-title");
  title.innerHTML = `<span style="display:inline-flex;vertical-align:-2px;margin-inline-end:8px">${icon("keyboard", 16)}</span>${t("shortcuts")}`;
}

export function showShortcuts(): void {
  $("shortcuts").hidden = false;
}
