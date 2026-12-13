/**
 * Toast notifications + a busy indicator (v0.4 polish).
 * Replaces blocking alert() calls; errors stay visible longer and are
 * announced to assistive tech via role="alert" / aria-live.
 */

export type ToastKind = "info" | "success" | "error";

function ensureHost(): HTMLElement {
  let host = document.getElementById("toast-host");
  if (!host) {
    host = document.createElement("div");
    host.id = "toast-host";
    host.setAttribute("aria-live", "polite");
    document.body.append(host);
  }
  return host;
}

export function toast(message: string, kind: ToastKind = "info"): void {
  const host = ensureHost();
  const el = document.createElement("div");
  el.className = `toast toast-${kind}`;
  if (kind === "error") el.setAttribute("role", "alert");
  el.textContent = message;
  const close = document.createElement("button");
  close.className = "toast-close";
  close.textContent = "✕";
  close.setAttribute("aria-label", "Dismiss");
  close.addEventListener("click", () => el.remove());
  el.append(close);
  host.append(el);
  // Cap the stack so a burst of errors cannot cover the reader.
  while (host.children.length > 4) host.firstElementChild?.remove();
  const ttl = kind === "error" ? 8000 : 4200;
  window.setTimeout(() => {
    el.classList.add("toast-out");
    window.setTimeout(() => el.remove(), 250);
  }, ttl);
}

/**
 * Busy overlay with a spinner + label. Reference-counted so overlapping
 * operations (open + thumbnail render) do not flicker it off early.
 */
let busyCount = 0;

export function setBusy(on: boolean, label = ""): void {
  busyCount = Math.max(0, busyCount + (on ? 1 : -1));
  let el = document.getElementById("busy-overlay");
  if (!el) {
    el = document.createElement("div");
    el.id = "busy-overlay";
    el.hidden = true;
    el.innerHTML = `<div class="busy-card"><div class="spinner" aria-hidden="true"></div><span id="busy-label"></span></div>`;
    el.setAttribute("role", "status");
    document.body.append(el);
  }
  if (label) {
    const labelEl = document.getElementById("busy-label");
    if (labelEl) labelEl.textContent = label;
  }
  el.hidden = busyCount === 0;
}

export async function withBusy<T>(label: string, fn: () => Promise<T>): Promise<T> {
  setBusy(true, label);
  try {
    return await fn();
  } finally {
    setBusy(false);
  }
}
