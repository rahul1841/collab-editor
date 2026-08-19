import { describe, expect, it } from "vitest";
import { diffDocumentLines } from "./diff";

describe("diffDocumentLines", () => {
  it("reports identical content as unchanged", () => {
    const diff = diffDocumentLines("same\ntext", "same\ntext");

    expect(diff.unchanged).toBe(true);
    expect(diff.lines).toHaveLength(0);
  });

  it("marks an inserted line as added and keeps surrounding context", () => {
    const diff = diffDocumentLines("one\ntwo", "one\nnew\ntwo");

    expect(diff.addedCount).toBe(1);
    expect(diff.removedCount).toBe(0);
    expect(diff.lines).toEqual([
      { type: "context", text: "one", beforeLine: 1, afterLine: 1 },
      { type: "added", text: "new", beforeLine: null, afterLine: 2 },
      { type: "context", text: "two", beforeLine: 2, afterLine: 3 },
    ]);
  });

  it("marks a deleted line as removed", () => {
    const diff = diffDocumentLines("one\ngone\ntwo", "one\ntwo");

    expect(diff.removedCount).toBe(1);
    expect(diff.addedCount).toBe(0);
    expect(
      diff.lines.find((line) => line.type === "removed")?.text,
    ).toBe("gone");
  });

  it("reports a replacement as both removed and added", () => {
    const diff = diffDocumentLines("intro\nold line\nend", "intro\nnew line\nend");

    expect(diff.removedCount).toBe(1);
    expect(diff.addedCount).toBe(1);
    expect(diff.lines.map((line) => line.type)).toEqual([
      "context",
      "removed",
      "added",
      "context",
    ]);
  });

  it("trims context far from the change and reports what it hid", () => {
    const before = Array.from({ length: 20 }, (_, index) => `line ${index}`);
    const after = [...before];
    after[10] = "changed";

    const diff = diffDocumentLines(before.join("\n"), after.join("\n"));

    // Three lines of context on each side, not the other fourteen.
    expect(diff.skippedBefore).toBe(7);
    expect(diff.skippedAfter).toBe(6);
    expect(diff.lines.filter((line) => line.type === "context")).toHaveLength(6);
  });

  it("handles content added to an empty document", () => {
    const diff = diffDocumentLines("", "first line");

    expect(diff.removedCount).toBe(1);
    expect(diff.addedCount).toBe(1);
    expect(diff.unchanged).toBe(false);
  });
});
