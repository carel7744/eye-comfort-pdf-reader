import { beforeEach, describe, expect, it } from "vitest";
import { addTab, removeTab, setDoc, state, tabById } from "../src/core/store";
import type { OpenDoc } from "../src/core/store";

function fakeDoc(id: string, page = 1): OpenDoc {
  return {
    record: {
      id, path: `file://${id}.pdf`, title: `${id}.pdf`, numPages: 10, sizeBytes: 1,
      addedAt: 0, lastOpenedAt: 0, lastPage: page, readSeconds: 0, favorite: false,
    },
    pdf: null as never,
    bytes: new ArrayBuffer(0),
    marks: { highlights: [], strokes: [], notes: [], markers: [], bookmarks: [] },
    page,
    numPages: 10,
    toc: [],
    ocr: new Map(),
    zoomMode: "width",
    zoomScale: 1,
  };
}

beforeEach(() => {
  state.tabs = [];
  state.doc = null;
});

describe("document tabs", () => {
  it("opening several documents keeps all of them, in order", () => {
    addTab(fakeDoc("a"));
    addTab(fakeDoc("b"));
    addTab(fakeDoc("c"));
    expect(state.tabs.map((t) => t.record.id)).toEqual(["a", "b", "c"]);
    expect(tabById("b")?.record.title).toBe("b.pdf");
    expect(tabById("missing")).toBeNull();
  });

  it("re-opening the same document replaces its tab instead of duplicating", () => {
    addTab(fakeDoc("a", 1));
    addTab(fakeDoc("b"));
    addTab(fakeDoc("a", 7));
    expect(state.tabs.map((t) => t.record.id)).toEqual(["a", "b"]);
    expect(tabById("a")?.page).toBe(7);
  });

  it("per-tab page and zoom survive in the tab objects", () => {
    const a = fakeDoc("a", 3);
    a.zoomMode = "custom";
    a.zoomScale = 1.75;
    addTab(a);
    addTab(fakeDoc("b", 9));
    expect(tabById("a")?.page).toBe(3);
    expect(tabById("a")?.zoomScale).toBe(1.75);
    expect(tabById("b")?.page).toBe(9);
  });

  it("closing the active tab activates the neighbour that slides into place", () => {
    const [a, b, c] = [fakeDoc("a"), fakeDoc("b"), fakeDoc("c")];
    [a, b, c].forEach(addTab);
    setDoc(b);
    expect(removeTab("b")?.record.id).toBe("c");
    expect(state.tabs.map((t) => t.record.id)).toEqual(["a", "c"]);
  });

  it("closing the last active tab falls back to the previous one", () => {
    const [a, b] = [fakeDoc("a"), fakeDoc("b")];
    [a, b].forEach(addTab);
    setDoc(b);
    expect(removeTab("b")?.record.id).toBe("a");
  });

  it("closing a background tab keeps the active document", () => {
    const [a, b] = [fakeDoc("a"), fakeDoc("b")];
    [a, b].forEach(addTab);
    setDoc(a);
    expect(removeTab("b")).toBeNull();
    expect(state.doc?.record.id).toBe("a");
  });

  it("closing the only tab leaves none; unknown ids are a no-op", () => {
    const a = fakeDoc("a");
    addTab(a);
    setDoc(a);
    expect(removeTab("nope")).toBeNull();
    expect(removeTab("a")).toBeNull();
    expect(state.tabs).toEqual([]);
  });
});
