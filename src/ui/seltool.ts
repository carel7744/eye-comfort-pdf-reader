/** Floating toolbar shown above a text selection. */

import { actions } from "../core/actions";
import { icon } from "../core/icons";
import { t } from "../core/i18n";
import { on, state } from "../core/store";
import type { SelectionState } from "../core/store";
import { $, el } from "../core/utils";

export function mountSelectionTool(): void {
  const tool = $("seltool");
  const hide = (): void => {
    tool.hidden = true;
  };

  const render = (selection: SelectionState | null): void => {
    if (!selection || !state.doc) {
      hide();
      return;
    }
    tool.innerHTML = "";
    const label = el("span", { class: "control__value", text: t("highlightColor") });
    label.style.padding = "0 4px 0 6px";
    tool.append(label);
    for (const color of state.settings.highlightColors) {
      const swatch = el("button", { class: "swatch", type: "button", title: color, "aria-label": color });
      swatch.style.background = color;
      swatch.addEventListener("click", () => {
        actions.highlightSelection(color);
        hide();
      });
      tool.append(swatch);
    }
    const sep = el("div", { class: "seltool__sep" });
    tool.append(sep);

    const act = (iconName: Parameters<typeof icon>[0], labelText: string, run: () => void): void => {
      const node = el("button", { class: "btn btn--icon btn--ghost", type: "button", title: labelText, "aria-label": labelText });
      node.innerHTML = icon(iconName, 15);
      node.addEventListener("click", () => {
        run();
        hide();
      });
      tool.append(node);
    };
    act("note", t("addNote"), () => actions.noteFromSelection());
    act("copy", t("copy"), () => actions.copySelection());
    act("sparkle", t("summarize"), () => actions.summarizeSelection());
    act("cards", t("makeCards"), () => actions.cardsFromSelection());

    tool.hidden = false;
    const rect = tool.getBoundingClientRect();
    const anchor = selection.anchor;
    const left = Math.min(
      Math.max(12, anchor.left + anchor.width / 2 - rect.width / 2),
      window.innerWidth - rect.width - 12,
    );
    const top = anchor.top - rect.height - 10 > 12 ? anchor.top - rect.height - 10 : anchor.top + 26;
    tool.style.left = `${left}px`;
    tool.style.top = `${top}px`;
  };

  on("ui", () => render(state.selection));
  window.addEventListener("scroll", () => hide(), { passive: true, capture: true });
  window.addEventListener("resize", () => hide());
  document.addEventListener("pointerdown", (event) => {
    if (!tool.contains(event.target as Node)) hide();
  });
  void render;
}
