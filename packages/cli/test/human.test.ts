// The default text report: summary first, then code that already fails, the next 3 break dates, changes in the next
// 90 days, one line counting what is hidden, and the --all hint. --all prints every line.
import { describe, expect, test } from "vitest";
import type { Finding, FileContext, ScanResult, Severity } from "@breakdate/core";
import { makeColors } from "../src/color.js";
import { renderHuman, totalLine } from "../src/report/human.js";
import { buildReport, type CheckReport } from "../src/report/model.js";

const NOW = "2026-12-22";
const c = makeColors(false);

function days(date: string): number {
  return Math.round((Date.parse(date) - Date.parse(NOW)) / 86_400_000);
}

function f(o: { file: string; line: number; date: string; eventId?: string; severity?: Severity; context?: FileContext; message?: string; confidence?: "official" | "tracker" }): Finding {
  const model = "gpt-4o";
  return {
    ruleId: "model-id",
    eventId: o.eventId ?? `ev-${o.date}`,
    file: o.file,
    line: o.line,
    column: 5,
    match: model,
    model,
    date: o.date,
    daysLeft: days(o.date),
    severity: o.severity ?? "breaks",
    context: o.context ?? "code",
    message: o.message ?? `${o.file} line ${o.line} breaks on ${o.date}.`,
    fixable: false,
    confidence: o.confidence ?? "official",
  };
}

function report(findings: Finding[], extra: Partial<Parameters<typeof buildReport>[1]> = {}): CheckReport {
  const result: ScanResult = { findings, filesScanned: 50, filesSkipped: 0, byEvent: {} };
  return buildReport(result, { today: NOW, root: ".", rootDir: "/tmp/p", prefix: "", includeDocs: false, ignore: [], filesSkippedBeforeScan: 0, ...extra });
}

/** A repo with old notes, old breaks, five upcoming dates and test lines. */
function repo(): Finding[] {
  const out: Finding[] = [];
  // Notes and mocked test lines (info) on old dates: these used to open the report.
  for (let i = 1; i <= 4; i++) out.push(f({ file: "src/types.ts", line: i, date: "2024-09-13", severity: "info", message: `Type list note ${i}.` }));
  for (let i = 1; i <= 3; i++) out.push(f({ file: "tests/test_chat.py", line: i, date: "2027-01-14", severity: "info", context: "test", message: `Mocked test ${i}.` }));
  // Five past dates with breaks, two lines each.
  for (const [n, d] of ["2023-01-04", "2024-01-04", "2025-03-01", "2025-11-01", "2026-12-01"].entries()) {
    out.push(f({ file: `old/a${n}.py`, line: 1, date: d }), f({ file: `tests/test_old${n}.py`, line: 1, date: d, context: "test" }));
  }
  // Next date: tests first in file order, then code, config and a notebook.
  out.push(f({ file: "a_tests/test_live.py", line: 1, date: "2027-01-14", eventId: "openai-2027-01-14-gpt-4o", context: "test" }));
  out.push(f({ file: "b_tests/test_live.py", line: 2, date: "2027-01-14", eventId: "openai-2027-01-14-gpt-4o", context: "test" }));
  out.push(f({ file: "z_app/chat.py", line: 8, date: "2027-01-14", eventId: "openai-2027-01-14-gpt-4o" }));
  out.push(f({ file: "z_app/chat.py", line: 8, date: "2027-01-14", eventId: "openai-2027-01-14-gpt-4o-mini" }));
  out.push(f({ file: "z_app/agent.py", line: 3, date: "2027-01-14", eventId: "openai-2027-01-14-gpt-4o" }));
  out.push(f({ file: "z_app/worker.py", line: 9, date: "2027-01-14", eventId: "openai-2027-01-14-gpt-4o" }));
  out.push(f({ file: "y_config/settings.yaml", line: 2, date: "2027-01-14", eventId: "openai-2027-01-14-gpt-4o", context: "config" }));
  out.push(f({ file: "x_nb/demo.ipynb", line: 40, date: "2027-01-14", eventId: "openai-2027-01-14-gpt-4o", context: "notebook" }));
  out.push(f({ file: "z_app/chat.py", line: 10, date: "2027-01-14", eventId: "openai-2027-01-14-gpt-4o", severity: "changes", message: "temperature is rejected." }));
  // Four later dates.
  for (const d of ["2027-02-01", "2027-03-01", "2027-04-01", "2027-05-01"]) out.push(f({ file: `later/${d}.py`, line: 1, date: d }));
  return out;
}

describe("default text report", () => {
  test("opens with the total line, then code that already fails, then the next dates", () => {
    const r = report(repo());
    const text = renderHuman(r, c);
    const lines = text.trimEnd().split("\n");
    expect(lines[0]).toBe(totalLine(r));
    const next = text.indexOf("14 Jan 2027, 23 days left: 7 lines break");
    const past = text.indexOf("Already past (code that still calls these fails today):");
    expect(past).toBeGreaterThan(0);
    expect(next).toBeGreaterThan(past);
    // Notes and mocked tests are hidden, never listed.
    expect(text).not.toContain("Type list note");
    expect(text).not.toContain("Mocked test");
    expect(text).not.toMatch(/[\u2013\u2014]/);
  });

  test("past dates that only tests name stay below the next dates", () => {
    const text = renderHuman(
      report([
        f({ file: "tests/test_old.py", line: 1, date: "2026-08-26", context: "test" }),
        f({ file: "app.py", line: 3, date: "2027-01-14" }),
      ]),
      c,
    );
    expect(text.indexOf("Already past")).toBeGreaterThan(text.indexOf("14 Jan 2027, 23 days left"));
  });

  test("counts lines, not findings: the total's fixable lines and the lines on the next date", () => {
    const twice = [
      { ...f({ file: "app.py", line: 8, date: "2027-01-14", eventId: "openai-2027-01-14-gpt-4o" }), fixable: true },
      { ...f({ file: "app.py", line: 8, date: "2027-01-14", eventId: "openai-2027-01-14-gpt-4o-mini" }), fixable: true },
      // A parameter next to the model is fixed with it, not a fix of its own.
      { ...f({ file: "app.py", line: 9, date: "2027-01-14", eventId: "openai-2027-01-14-gpt-4o", severity: "changes" }), fixable: true },
    ];
    const r = report(twice);
    expect(totalLine(r)).toContain(" 1 line breaks, 1 line needs a change.");
    expect(totalLine(r)).toContain(" 1 line fixable with npx breakdate fix.");
    expect(r.summary.next?.lines).toBe(1);
    // The JSON count of findings keeps its meaning.
    expect(r.summary.fixable).toBe(3);
    const failing = report(twice, { failWithinDays: 30 });
    expect(renderHuman(failing, c)).toContain("--fail-within 30d: 1 breaking line is due within 30 days or already past. Exit code 1.");
    expect(failing.fail?.count).toBe(2);
  });

  test("lists code, config and notebook lines before test lines, at most 5 per date, then a count", () => {
    const text = renderHuman(report(repo()), c);
    const block = text.slice(text.indexOf("14 Jan 2027, 23 days left"), text.indexOf("1 Feb 2027"));
    const order = ["z_app/agent.py:3", "z_app/chat.py:8", "z_app/worker.py:9", "y_config/settings.yaml:2", "x_nb/demo.ipynb:40"].map((s) => block.indexOf(s));
    for (const i of order) expect(i).toBeGreaterThan(-1);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(block).not.toContain("test_live.py");
    expect(block).toContain("  and 2 more");
    // Two findings on one line show once.
    expect(block.match(/z_app\/chat\.py:8/g)).toHaveLength(1);
    expect(block).toContain("(and 1 more on this line)");
  });

  test("shows the next 3 dates, the changes due in 90 days, and at most 3 past dates", () => {
    const text = renderHuman(report(repo()), c);
    expect(text).toContain("1 Feb 2027, 41 days left: 1 line breaks");
    expect(text).toContain("1 Mar 2027, 69 days left: 1 line breaks");
    expect(text).not.toContain("1 Apr 2027");
    expect(text).not.toContain("later/2027-05-01.py");
    expect(text).toContain("Changes in the next 90 days:\n  14 Jan 2027, 23 days left: 1 line needs a change");
    const past = text.slice(text.indexOf("Already past"), text.indexOf("14 Jan 2027, 23 days left"));
    const pastLines = past.split("\n").slice(1).filter((l) => /^  \d/.test(l));
    expect(pastLines).toHaveLength(3);
    // Newest first, one line each: date, event, line count, one example with code before tests.
    expect(pastLines[0]).toMatch(/^  1 Dec 2026, 21 days ago: ev-2026-12-01, 2 lines, like old\/a4\.py:1$/);
    expect(pastLines[2]).toContain("1 Mar 2025");
  });

  test("ends with one line counting what is hidden, and the --all hint", () => {
    const text = renderHuman(report(repo()), c);
    const lines = text.trimEnd().split("\n");
    const hint = lines.indexOf("Run with --all to see every line.");
    expect(hint).toBeGreaterThan(0);
    expect(lines[hint - 1]).toBe(
      "Not shown: 4 notes, 3 test lines that name retiring models but make no live call (not counted as breaks), 2 more past dates (4 lines), 2 later dates (2 lines).",
    );
    expect(lines[lines.length - 1]).toMatch(/^Breakdate .*\. Data as of .*\. Today is 22 Dec 2026\.$/);
  });

  test("a tracker date is labelled in its heading", () => {
    const r = report([f({ file: "a.py", line: 1, date: "2026-12-24", confidence: "tracker" })]);
    expect(renderHuman(r, c)).toContain("24 Dec 2026, 2 days left: 1 line breaks (reported, check vendor)");
  });

  test("with nothing ahead it says so, and still lists what is past", () => {
    const r = report([f({ file: "a.py", line: 1, date: "2025-01-01" })]);
    const text = renderHuman(r, c);
    expect(text).toContain("Nothing breaks from today on.");
    expect(text).toContain("Already past");
    expect(text).toContain("a.py:1");
  });

  test("a clean project prints the total line and no hint", () => {
    const text = renderHuman(report([]), c);
    expect(text.split("\n")[0]).toMatch(/^No breaking lines found\./);
    expect(text).not.toContain("--all");
  });

  test("names at most 3 files it could not scan, and counts the rest", () => {
    const notScanned = Array.from({ length: 5 }, (_, i) => ({ path: `big${i}.json`, reason: "too-large" as const }));
    const r = report([f({ file: "a.py", line: 1, date: "2027-01-14" })], { notScanned, skippedBy: { "too-large": 5 } });
    expect(renderHuman(r, c)).toContain("Not scanned, check by hand: big0.json (over 1 MB of text), big1.json (over 1 MB of text), big2.json (over 1 MB of text), and 2 more.");
    expect(renderHuman(r, c, { all: true })).toContain("big4.json (over 1 MB of text).");
  });

  test("--quiet prints only the total line", () => {
    expect(renderHuman(report(repo()), c, { quiet: true }).trimEnd().split("\n")).toHaveLength(1);
  });
});

describe("--all", () => {
  test("prints every line grouped by date, notes included, with the total at the end", () => {
    const r = report(repo());
    const text = renderHuman(r, c, { all: true });
    const lines = text.trimEnd().split("\n");
    expect(lines[0]).toMatch(/^Breakdate /);
    expect(text).toContain("Type list note 1.");
    expect(text).toContain("Mocked test 3.");
    expect(text).toContain("later/2027-05-01.py:1:5");
    expect(text.indexOf("13 Sep 2024, already past")).toBeLessThan(text.indexOf("14 Jan 2027, 23 days left"));
    expect(lines[lines.length - 1]).toBe(totalLine(r));
    expect(text).not.toContain("Run with --all");
  });
});
