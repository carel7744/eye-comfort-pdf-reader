import { describe, expect, it, vi } from "vitest";
import { History, type Command } from "../src/core/history";

function counter() {
  const log: string[] = [];
  const cmd = (name: string): Command => ({
    label: name,
    undo: () => log.push(`undo ${name}`),
    redo: () => log.push(`redo ${name}`),
  });
  return { log, cmd };
}

describe("History", () => {
  it("undoes in reverse order and redoes in order", () => {
    const { log, cmd } = counter();
    const h = new History();
    h.push(cmd("a"));
    h.push(cmd("b"));
    expect(h.undo()?.label).toBe("b");
    expect(h.undo()?.label).toBe("a");
    expect(h.undo()).toBeNull();
    expect(h.redo()?.label).toBe("a");
    expect(h.redo()?.label).toBe("b");
    expect(h.redo()).toBeNull();
    expect(log).toEqual(["undo b", "undo a", "redo a", "redo b"]);
  });

  it("a new action drops the redo branch", () => {
    const { cmd } = counter();
    const h = new History();
    h.push(cmd("a"));
    h.undo();
    expect(h.canRedo).toBe(true);
    h.push(cmd("b"));
    expect(h.canRedo).toBe(false);
    expect(h.canUndo).toBe(true);
  });

  it("keeps at most `limit` commands", () => {
    const { cmd } = counter();
    const h = new History(3);
    for (const n of ["a", "b", "c", "d"]) h.push(cmd(n));
    const seen: string[] = [];
    for (let c = h.undo(); c; c = h.undo()) seen.push(c.label);
    expect(seen).toEqual(["d", "c", "b"]);
  });

  it("clear empties both stacks and notifies", () => {
    const { cmd } = counter();
    const onChange = vi.fn();
    const h = new History(10, onChange);
    h.push(cmd("a"));
    h.undo();
    onChange.mockClear();
    h.clear();
    expect(h.canUndo || h.canRedo).toBe(false);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("a command whose undo throws stays on the undo stack", () => {
    const h = new History();
    h.push({ label: "x", undo: () => { throw new Error("boom"); }, redo: () => {} });
    expect(() => h.undo()).toThrow("boom");
    expect(h.canUndo).toBe(true);
    expect(h.canRedo).toBe(false);
  });

  it("a command whose redo throws stays on the redo stack", () => {
    let fail = false;
    const h = new History();
    h.push({ label: "x", undo: () => {}, redo: () => { if (fail) throw new Error("boom"); } });
    h.undo();
    fail = true;
    expect(() => h.redo()).toThrow("boom");
    expect(h.canRedo).toBe(true);
    expect(h.canUndo).toBe(false);
  });
});