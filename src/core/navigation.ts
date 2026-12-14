/**
 * Programmatic navigation vs. scroll-derived page tracking.
 *
 * goToPage() sets the current page immediately, then smooth-scrolls there.
 * During that animation the scroll handler still sees the old page under the
 * viewport midpoint and would revert the current page (and the tab's saved
 * page) to where the scroll started — so switching tabs mid-animation lost
 * the destination page. A pending navigation suppresses scroll-derived page
 * changes until the scroll arrives at its target or the hold expires; a
 * user wheel/touch clears it (handled by the viewer).
 */

export interface PendingNav {
  page: number;
  /** Scroll offset the navigation is heading for. */
  top: number;
  /** Timestamp after which scroll tracking takes over again. */
  until: number;
}

export function pendingNav(page: number, top: number, now: number, holdMs = 1500): PendingNav {
  return { page, top, until: now + holdMs };
}

export type ScrollPageAction = "suppress" | "clear" | "none";

/** What the scroll handler should do about the page it derived from scrollTop. */
export function scrollPageAction(
  pending: PendingNav | null,
  scrollTop: number,
  now: number,
): ScrollPageAction {
  if (!pending) return "none";
  if (Math.abs(scrollTop - pending.top) <= 4) return "clear"; // arrived
  if (now > pending.until) return "clear"; // hold expired, scroll wins
  return "suppress"; // still travelling: keep the destination page
}
