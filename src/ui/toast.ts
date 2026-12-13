/** Transient status messages, bottom centre. */

import { icon } from "../core/icons";
import { $, el } from "../core/utils";

type Kind = "info" | "success" | "error";

export function toast(message: string, kind: Kind = "info", ms = 3200): void {
  const host = $("toasts");
  const node = el("div", { class: "toast", "data-kind": kind, role: "status" });
  const glyph = kind === "error" ? "alert" : kind === "success" ? "check" : "info";
  node.innerHTML = `<span class="toast__icon">${icon(glyph, 15)}</span><span>${escape(message)}</span>`;
  host.append(node);
  window.setTimeout(() => {
    node.style.transition = "opacity 160ms ease";
    node.style.opacity = "0";
    window.setTimeout(() => node.remove(), 200);
  }, ms);
}

function escape(text: string): string {
  return text.replace(/[&<>"]/g, (char) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[char] ?? char));
}

let busyCount = 0;

export function setBusy(busy: boolean): void {
  busyCount = Math.max(0, busyCount + (busy ? 1 : -1));
  $("busy").hidden = busyCount === 0;
}
