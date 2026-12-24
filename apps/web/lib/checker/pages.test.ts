// Pure helpers behind the result page and its full-list pages.
import { describe, expect, it } from "vitest";
import type { Finding } from "@breakdate/core";
import type { CheckSuccess } from "./index";
import {
  changedLineCount,
  diffPath,
  diffPreview,
  findingsPath,
  groupCountsText,
  paginate,
  paginateFindings,
  parsePage,
  stepsPath,
  summarizeGroups,
  verdictLead,
} from "./pages";

const f = (eventId: string, line: number, date = "2027-01-14"): Finding => ({
  ruleId: "model-id",
  eventId,
  file: "a.py",
  line,
  column: 1,
  match: "gpt-4o",
  date,
  daysLeft: 23,
  severity: "breaks",
  context: "code",
  message: "m",
  fixable: line % 2 === 0,
  confidence: "official",
});

describe("paths", () => {
  it("builds plain links, with the event encoded and page 1 left out", () => {
    expect(findingsPath("Acme/App")).toBe("/check/Acme/App/findings");
    expect(findingsPath("Acme/App", { event: "a b&c", page: 1 })).toBe("/check/Acme/App/findings?event=a+b%26c");
    expect(findingsPath("Acme/App", { page: 3 })).toBe("/check/Acme/App/findings?page=3");
    expect(stepsPath("Acme/App", 2)).toBe("/check/Acme/App/steps?page=2");
    expect(diffPath("Acme/App")).toBe("/check/Acme/App/fix.diff");
  });
});

describe("parsePage and paginate", () => {
  it("accepts whole numbers only and keeps the page in range", () => {
    expect(parsePage(undefined, 5)).toBe(1);
    expect(parsePage("3", 5)).toBe(3);
    expect(parsePage("9", 5)).toBe(5);
    expect(parsePage(["2", "4"], 5)).toBe(2);
    for (const bad of ["0", "-1", "1.5", "1e3", "abc", "", "9999999"]) expect(parsePage(bad, 5)).toBeLessThanOrEqual(5);
    expect(parsePage("0", 5)).toBe(1);
    const p = paginate(Array.from({ length: 120 }, (_, i) => i), "3");
    expect(p).toMatchObject({ page: 3, pages: 3, start: 100, total: 120 });
    expect(p.items).toHaveLength(20);
  });
});

describe("paginateFindings", () => {
  it("counts a heading row for each date and event on a page", () => {
    const one = Array.from({ length: 120 }, (_, i) => f("e1", i + 1));
    const a = paginateFindings(one, "1", true);
    expect(a.items).toHaveLength(49);
    expect(a.pages).toBe(3);
    expect(paginateFindings(one, "3", true).items).toHaveLength(120 - 98);
    expect(paginateFindings(one, "1", false).items).toHaveLength(50);
    const spread = Array.from({ length: 60 }, (_, i) => f(`e${String(i).padStart(2, "0")}`, 1));
    expect(paginateFindings(spread, "1", true).items).toHaveLength(25);
    expect(paginateFindings([], "4", true)).toMatchObject({ items: [], page: 1, pages: 1, total: 0 });
    // Every finding is on exactly one page.
    const pages = paginateFindings(spread, "1", true).pages;
    const seen = Array.from({ length: pages }, (_, i) => paginateFindings(spread, String(i + 1), true).items).flat();
    expect(seen).toEqual(spread);
  });
});

describe("summarizeGroups", () => {
  it("uses the whole-scan count when the stored list was capped", () => {
    const g = summarizeGroups([f("e1", 1), f("e1", 2), f("e2", 3, "2027-02-01")], { e1: 300, e2: 1 });
    expect(g).toEqual([
      { eventId: "e1", date: "2027-01-14", confidence: "official", stored: 2, total: 300, breaking: 2, fixable: 1 },
      { eventId: "e2", date: "2027-02-01", confidence: "official", stored: 1, total: 1, breaking: 1, fixable: 0 },
    ]);
  });
});

describe("diffPreview", () => {
  it("cuts at a line end and counts changed lines without file headers", () => {
    const diff = "--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\n";
    expect(changedLineCount(diff)).toBe(2);
    expect(diffPreview(diff, 1000)).toEqual({ text: diff, cut: false });
    const cut = diffPreview(diff, 20);
    expect(cut.cut).toBe(true);
    expect(cut.text.endsWith("\n")).toBe(true);
    expect(diff.startsWith(cut.text)).toBe(true);
  });
});

describe("groupCountsText", () => {
  it("says stop working in plain grammar and leaves out the scanner's per-finding fix guess", () => {
    const g = summarizeGroups([f("e1", 1), f("e1", 2), { ...f("e1", 3), severity: "info" }], undefined)[0]!;
    expect(groupCountsText(g)).toBe("3 findings, 2 stop working");
    const one = summarizeGroups([f("e1", 1), { ...f("e1", 2), severity: "info" }], undefined)[0]!;
    expect(groupCountsText(one)).toBe("2 findings, 1 stops working");
    // A count of fixable findings could disagree with the fix plan (4 findings marked fixable, 2 edits made).
    expect(groupCountsText(g)).not.toMatch(/safe fix/);
  });
});

describe("verdictLead", () => {
  const TODAY = "2026-12-22";
  const MINI = "openai-2027-01-14-gpt-4o-mini";
  const row = (over: Partial<ReturnType<typeof f>> = {}) => ({ ...f(MINI, 1), file: "app/api.ts", fixable: true, ...over });
  function check(findings: ReturnType<typeof f>[], over: Partial<CheckSuccess> = {}): CheckSuccess {
    const breaking = findings.filter((x) => x.severity === "breaks");
    const first = [...breaking].sort((a, b) => a.date.localeCompare(b.date))[0];
    return {
      ok: true,
      scanId: "s",
      repo: "Acme/App",
      commitSha: "0".repeat(40),
      result: { findings, filesScanned: 9, filesSkipped: 0, byEvent: {}, ...(first ? { earliest: { date: first.date, daysLeft: 23, eventId: first.eventId } } : {}) },
      scannedAt: `${TODAY}T10:00:00.000Z`,
      scanDay: TODAY,
      dataAsOf: TODAY,
      defaultBranch: "main",
      fix: { diff: "", diffTruncated: false, edits: 0, filesChanged: 0, manual: [], manualTotal: 0 },
      archive: null,
      totalFindings: findings.length,
      breakingCount: breaking.length,
      fixableCount: findings.filter((x) => x.fixable).length,
      ...over,
    };
  }

  it("never says Breakdate can fix all of them while manual steps remain, and counts edits, not findings", () => {
    // Shaped like alanagoyal/messages on 22 Dec 2026: 4 findings all marked fixable, 2 edits, 2 manual steps.
    const findings = [row(), row({ line: 2, severity: "changes" }), row({ line: 3, severity: "info" }), row({ line: 4, severity: "info" })];
    const lead = verdictLead(check(findings, { fix: { diff: "", diffTruncated: false, edits: 2, filesChanged: 1, manual: [], manualTotal: 2 } }), TODAY);
    expect(lead).toBe(
      "4 findings in 1 file. 1 line stops working on 14 Jan 2027: OpenAI shuts down gpt-4o-mini. Breakdate can make 2 safe edits in 1 file. 2 steps still need you, listed below.",
    );
    expect(lead).not.toMatch(/\ball\b/);
  });

  it("says when nothing can be changed automatically, and how many steps need a person", () => {
    const lead = verdictLead(check([row()], { fix: { diff: "", diffTruncated: false, edits: 0, filesChanged: 0, manual: [], manualTotal: 1 } }), TODAY);
    expect(lead).toBe("1 line stops working on 14 Jan 2027: OpenAI shuts down gpt-4o-mini. None can be changed automatically. 1 step needs you, listed below.");
  });

  it("names the first date only as the first when lines break on more than one date", () => {
    const lead = verdictLead(check([row(), row({ line: 2 }), row({ line: 3, eventId: "openai-2027-01-14-gpt-4o", date: "2027-03-01" })]), TODAY);
    expect(lead.startsWith("3 lines stop working. The first date is 14 Jan 2027: OpenAI shuts down gpt-4o-mini.")).toBe(true);
  });

  it("uses the past tense once the date has passed", () => {
    const lead = verdictLead(check([row()]), "2027-01-20");
    expect(lead.startsWith("1 line stopped working on 14 Jan 2027: OpenAI shuts down gpt-4o-mini.")).toBe(true);
  });

  it("falls back to finding counts, never to all, when there is no stored fix plan", () => {
    const lead = verdictLead(check([row(), row({ line: 2 })], { fix: null }), TODAY);
    expect(lead).toBe("2 lines stop working on 14 Jan 2027: OpenAI shuts down gpt-4o-mini. 2 findings have a safe fix. Run npx breakdate fix in the repo to see the edits.");
  });

  it("counts lines to check apart, and never says nothing stops working when there are some", () => {
    const only = verdictLead(check([row({ severity: "info", fixable: false, check: true })]), TODAY);
    expect(only).toBe(
      "1 finding is worth a look, but Breakdate found no call that stops working. 1 line names a retiring model, but Breakdate cannot see a call that uses it. Check that line yourself. None can be changed automatically. The details are below.",
    );
    const mixed = verdictLead(check([row({}), row({ line: 90, severity: "info", fixable: false, check: true }), row({ line: 91, severity: "info", fixable: false, check: true })]), TODAY);
    expect(mixed).toContain("2 lines name a retiring model, but Breakdate cannot see a call that uses them. Check those lines yourself.");
  });

  it("says nothing stops working when no line breaks", () => {
    const lead = verdictLead(check([row({ severity: "info", fixable: false })]), TODAY);
    expect(lead).toBe("1 finding is worth a look, but nothing stops working. None can be changed automatically. The details are below.");
  });
});
