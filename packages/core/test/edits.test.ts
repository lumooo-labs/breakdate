import { describe, expect, test } from "vitest";
import { type TextEdit, applyEdits, unifiedDiff } from "../src/index.js";

const f = (content: string) => [{ path: "a.txt", content }];
const e = (start: number, end: number, newText: string): TextEdit => ({ file: "a.txt", start, end, newText, ruleId: "t" });

describe("applyEdits", () => {
  test("applies in any order, using original offsets", () => {
    const edits = [e(0, 1, "H"), e(6, 11, "there"), e(11, 11, "!")];
    expect(applyEdits(f("hello world"), edits)[0]!.content).toBe("Hello there!");
    expect(applyEdits(f("hello world"), [...edits].reverse())[0]!.content).toBe("Hello there!");
  });

  test("insert at the start of a replaced range goes before it", () => {
    expect(applyEdits(f("abc"), [e(1, 2, "X"), e(1, 1, "_")])[0]!.content).toBe("a_Xc");
  });

  test("identical duplicate edits apply once", () => {
    expect(applyEdits(f("abc"), [e(1, 1, "_"), e(1, 1, "_")])[0]!.content).toBe("a_bc");
  });

  test("overlaps throw", () => {
    expect(() => applyEdits(f("abcdef"), [e(0, 3, "x"), e(2, 4, "y")])).toThrow(/overlapping/);
    expect(() => applyEdits(f("abcdef"), [e(2, 2, "x"), e(2, 2, "y")])).toThrow(/overlapping/);
    expect(() => applyEdits(f("abcdef"), [e(1, 4, "x"), e(2, 2, "y")])).toThrow(/overlapping/);
    expect(() => applyEdits(f("abcdef"), [e(1, 3, "x"), e(1, 3, "y")])).toThrow(/overlapping/);
  });

  test("touching edits are fine", () => {
    expect(applyEdits(f("abcdef"), [e(0, 2, "X"), e(2, 4, "Y")])[0]!.content).toBe("XYef");
  });

  test("bad ranges and unknown files throw", () => {
    expect(() => applyEdits(f("abc"), [e(2, 9, "x")])).toThrow(/out of range/);
    expect(() => applyEdits(f("abc"), [e(2, 1, "x")])).toThrow(/out of range/);
    expect(() => applyEdits(f("abc"), [{ ...e(0, 1, "x"), file: "b.txt" }])).toThrow(/no file/);
  });

  test("does not mutate input and keeps untouched files", () => {
    const files = [
      { path: "a.txt", content: "abc" },
      { path: "b.txt", content: "keep" },
    ];
    const out = applyEdits(files, [e(0, 1, "A")]);
    expect(files[0]!.content).toBe("abc");
    expect(out[1]).toBe(files[1]);
    expect(out[0]!.content).toBe("Abc");
  });
});

describe("unifiedDiff", () => {
  const before = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join("\n") + "\n";

  test("one change with 3 lines of context", () => {
    const after = before.replace("line 10\n", "line ten\n");
    expect(unifiedDiff([{ path: "x.py", content: before }], [{ path: "x.py", content: after }])).toBe(
      "--- a/x.py\n+++ b/x.py\n@@ -7,7 +7,7 @@\n line 7\n line 8\n line 9\n-line 10\n+line ten\n line 11\n line 12\n line 13\n",
    );
  });

  test("an insertion", () => {
    const after = before.replace("line 2\n", "line 2\nnew\n");
    expect(unifiedDiff([{ path: "x", content: before }], [{ path: "x", content: after }])).toBe(
      "--- a/x\n+++ b/x\n@@ -1,5 +1,6 @@\n line 1\n line 2\n+new\n line 3\n line 4\n line 5\n",
    );
  });

  test("close changes share a hunk, far ones split", () => {
    const near = before.replace("line 3\n", "THREE\n").replace("line 8\n", "EIGHT\n");
    const d1 = unifiedDiff([{ path: "x", content: before }], [{ path: "x", content: near }]);
    expect(d1.match(/^@@/gm)).toHaveLength(1);
    expect(d1).toContain("@@ -1,11 +1,11 @@");
    const far = before.replace("line 2\n", "TWO\n").replace("line 19\n", "NINETEEN\n");
    const d2 = unifiedDiff([{ path: "x", content: before }], [{ path: "x", content: far }]);
    expect(d2.match(/^@@/gm)).toHaveLength(2);
    expect(d2).toContain("@@ -1,5 +1,5 @@");
    expect(d2).toContain("@@ -16,5 +16,5 @@");
  });

  test("no newline at end of file", () => {
    expect(unifiedDiff([{ path: "x", content: "a\nb" }], [{ path: "x", content: "a\nc" }])).toBe(
      "--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n a\n-b\n\\ No newline at end of file\n+c\n\\ No newline at end of file\n",
    );
    expect(unifiedDiff([{ path: "x", content: "a\nb" }], [{ path: "x", content: "a\nb\n" }])).toBe(
      "--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n a\n-b\n\\ No newline at end of file\n+b\n",
    );
  });

  test("unchanged files are left out, added and deleted files use /dev/null", () => {
    const d = unifiedDiff(
      [
        { path: "same", content: "x\n" },
        { path: "gone", content: "bye\n" },
      ],
      [
        { path: "same", content: "x\n" },
        { path: "new", content: "hi\n" },
      ],
    );
    expect(d).toBe("--- a/gone\n+++ /dev/null\n@@ -1 +0,0 @@\n-bye\n--- /dev/null\n+++ b/new\n@@ -0,0 +1 @@\n+hi\n");
    expect(unifiedDiff([{ path: "same", content: "x\n" }], [{ path: "same", content: "x\n" }])).toBe("");
  });

  test("many scattered changes in a big file", () => {
    const big = Array.from({ length: 5000 }, (_, i) => `row ${i}`).join("\n") + "\n";
    const changed = big.replace(/^row (\d*7)$/gm, "ROW $1");
    const d = unifiedDiff([{ path: "big", content: big }], [{ path: "big", content: changed }]);
    expect(d.split("\n").filter((l) => l.startsWith("+ROW")).length).toBe(500);
    expect(d.split("\n").filter((l) => l.startsWith("-row")).length).toBe(500);
  });
});
