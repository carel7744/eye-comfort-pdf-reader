import { describe, expect, it } from "vitest";
import { pendingNav, scrollPageAction } from "../src/core/navigation";

describe("pending navigation vs scroll page tracking", () => {
  it("suppresses scroll-derived page changes while travelling to the target", () => {
    const nav = pendingNav(2, 1200, 1000);
    // Mid smooth-scroll: viewport midpoint is still on page 1.
    expect(scrollPageAction(nav, 100, 1100)).toBe("suppress");
    expect(scrollPageAction(nav, 700, 1400)).toBe("suppress");
  });

  it("clears once the scroll arrives at the target", () => {
    const nav = pendingNav(2, 1200, 1000);
    expect(scrollPageAction(nav, 1197, 1300)).toBe("clear");
    expect(scrollPageAction(nav, 1200, 1300)).toBe("clear");
  });

  it("clears after the hold expires so manual scrolling wins again", () => {
    const nav = pendingNav(2, 1200, 1000, 1500);
    expect(scrollPageAction(nav, 100, 2501)).toBe("clear");
  });

  it("does nothing without a pending navigation", () => {
    expect(scrollPageAction(null, 500, 1000)).toBe("none");
  });
});
