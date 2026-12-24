import { scan } from "@breakdate/core";
import type { Finding, ScanResult } from "@breakdate/core";
import type { BreakEvent } from "@breakdate/data";
import { describe, expect, it } from "vitest";
import {
  ANNOTATION_CAP,
  MAX_SUMMARY_ROWS,
  alertsTip,
  cell,
  computeOutputs,
  dateSections,
  daysText,
  failureFor,
  leftOutText,
  levelFor,
  logLines,
  planAnnotations,
  renderSummary,
  selectReported,
} from "../src/report.js";
import { BASIC } from "./helpers.js";

const TODAY = "2026-12-22";

function finding(over: Partial<Finding> = {}): Finding {
  return {
    ruleId: "model-id",
    eventId: "openai-2027-01-14-gpt-4o",
    file: "src/a.py",
    line: 1,
    column: 1,
    match: "gpt-4o",
    model: "gpt-4o",
    date: "2027-01-14",
    daysLeft: 23,
    severity: "breaks",
    context: "code",
    message: "gpt-4o stops working on 14 Jan 2027 (23 days). Replace with gpt-6-luna.",
    replacement: "gpt-6-luna",
    fixable: true,
    confidence: "official",
    docsUrl: "https://developers.openai.com/api/docs/deprecations",
    ...over,
  };
}

function result(findings: Finding[]): ScanResult {
  const byEvent: Record<string, number> = {};
  let earliest: ScanResult["earliest"];
  for (const f of findings) {
    byEvent[f.eventId] = (byEvent[f.eventId] ?? 0) + 1;
    if (f.severity === "breaks" && (!earliest || f.date < earliest.date)) earliest = { date: f.date, daysLeft: f.daysLeft, eventId: f.eventId };
  }
  const r: ScanResult = { findings, filesScanned: 3, filesSkipped: 0, byEvent };
  if (earliest) r.earliest = earliest;
  return r;
}

const basicResult = () => scan(Object.entries(BASIC).map(([path, content]) => ({ path, content })), { today: TODAY });
const emptyPlan = () => planAnnotations([]);

describe("levelFor", () => {
  it("errors only for breaking lines inside fail-within", () => {
    expect(levelFor(finding(), 30)).toBe("error");
    expect(levelFor(finding(), 23)).toBe("error");
    expect(levelFor(finding(), 22)).toBe("warning");
    expect(levelFor(finding())).toBe("warning");
    expect(levelFor(finding({ daysLeft: -4 }), 0)).toBe("error");
    expect(levelFor(finding({ severity: "changes" }), 30)).toBe("notice");
    expect(levelFor(finding({ severity: "info" }), 30)).toBe("notice");
  });
});

describe("daysText", () => {
  it("reads naturally", () => {
    expect(daysText(23)).toBe("23 days left");
    expect(daysText(1)).toBe("1 day left");
    expect(daysText(0)).toBe("today");
    expect(daysText(-1)).toBe("1 day ago");
    expect(daysText(-6)).toBe("6 days ago");
  });
});

describe("planAnnotations", () => {
  it("keeps the most urgent first and caps each kind", () => {
    const fs: Finding[] = [];
    for (let i = 0; i < 15; i++) fs.push(finding({ file: `b${i}.py` }));
    for (let i = 0; i < 12; i++) fs.push(finding({ file: `c${i}.py`, date: "2027-06-01", daysLeft: 161 }));
    for (let i = 0; i < 3; i++) fs.push(finding({ file: `d${i}.py`, severity: "changes" }));
    const plan = planAnnotations(fs, 30);
    expect(plan.total).toEqual({ error: 15, warning: 12, notice: 3 });
    expect(plan.leftOut).toEqual({ error: 15 - ANNOTATION_CAP.error, warning: 2, notice: 0 });
    expect(plan.shown.filter((a) => a.level === "error")).toHaveLength(ANNOTATION_CAP.error);
    expect(plan.shown[0]!.level).toBe("error");
    expect(leftOutText(plan, { summary: true, findings: fs.length })).toBe(
      "Annotations show 9 of 15 errors, 10 of 12 warnings. GitHub shows at most 10 of each kind per step. The job summary lists every line.",
    );
  });
  it("only says the summary lists every line when it does", () => {
    const plan = planAnnotations(Array.from({ length: 12 }, (_, i) => finding({ file: `f${i}.py` })));
    expect(leftOutText(plan, { summary: true, findings: 301 })).toBe(
      `Annotations show 10 of 12 warnings. GitHub shows at most 10 of each kind per step. The job summary lists the first ${MAX_SUMMARY_ROWS} lines. Run npx breakdate check --all to see every line.`,
    );
    expect(leftOutText(plan, { summary: false, findings: 12 })).toBe(
      "Annotations show 10 of 12 warnings. GitHub shows at most 10 of each kind per step. Run npx breakdate check --all to see every line.",
    );
  });
  it("sorts by date before file", () => {
    const plan = planAnnotations([
      finding({ file: "a.py", date: "2027-06-01", daysLeft: 161 }),
      finding({ file: "z.py", date: "2027-01-14", daysLeft: 23 }),
    ]);
    expect(plan.shown.map((a) => a.finding.file)).toEqual(["z.py", "a.py"]);
  });
  it("puts the next break date before old past dates, so it is not crowded out", () => {
    // A repo with many lines that broke in 2023 and a few that break on 14 Jan 2027 (the langchain case).
    const fs: Finding[] = [];
    for (let i = 0; i < 20; i++) fs.push(finding({ file: `old${String(i).padStart(2, "0")}.py`, date: "2023-03-23", daysLeft: -1370, eventId: "old" }));
    for (let i = 0; i < 3; i++) fs.push(finding({ file: `mid${i}.py`, date: "2025-06-01", daysLeft: -569, eventId: "mid" }));
    for (let i = 0; i < 3; i++) fs.push(finding({ file: `new${i}.py` }));
    const plan = planAnnotations(fs, 30);
    const errors = plan.shown.filter((a) => a.level === "error").map((a) => a.finding.file);
    expect(errors).toHaveLength(ANNOTATION_CAP.error);
    expect(errors.slice(0, 6)).toEqual(["new0.py", "new1.py", "new2.py", "mid0.py", "mid1.py", "mid2.py"]);
    expect(plan.shown[0]!.title).toBe("Breaks on 14 Jan 2027, 23 days left");
  });
  it("writes a title and adds the fix hint and docs link", () => {
    const [a] = planAnnotations([finding()]).shown;
    expect(a!.title).toBe("Breaks on 14 Jan 2027, 23 days left");
    expect(a!.message).toBe(
      "gpt-4o stops working on 14 Jan 2027 (23 days). Replace with gpt-6-luna. Run npx breakdate fix to apply the safe fix. Details: https://developers.openai.com/api/docs/deprecations",
    );
    const [b] = planAnnotations([finding({ daysLeft: -2, fixable: false, docsUrl: undefined })]).shown;
    expect(b!.title).toBe("Broke on 14 Jan 2027, 2 days ago");
    expect(b!.message).not.toContain("breakdate fix");
    expect(leftOutText(planAnnotations([finding()]), { summary: true, findings: 1 })).toBeNull();
  });
});

describe("outputs and failure", () => {
  it("computes outputs from a real scan", () => {
    expect(computeOutputs(basicResult())).toEqual({ "earliest-date": "2027-01-14", "days-left": "23", findings: "5", breaking: "3" });
    expect(computeOutputs(result([]))).toEqual({ "earliest-date": "", "days-left": "", findings: "0", breaking: "0" });
  });

  it("counts two findings on one line as one line", () => {
    const r = result([finding({ line: 4 }), finding({ line: 4, column: 30, ruleId: "temperature" }), finding({ line: 9 })]);
    expect(computeOutputs(r)).toMatchObject({ findings: "3", breaking: "2" });
    expect(failureFor(r, 30)).toMatch(/^2 lines break within 30 days/);
    expect(failureFor(result([finding({ line: 4 }), finding({ line: 4, column: 30 })]), 30)).toMatch(/^1 line breaks within 30 days/);
  });
  it("fails only when a breaking line is inside the window", () => {
    const r = result([finding(), finding({ file: "b.py", date: "2027-06-01", daysLeft: 161 }), finding({ severity: "changes", daysLeft: 1 })]);
    expect(failureFor(r)).toBeNull();
    expect(failureFor(r, 22)).toBeNull();
    expect(failureFor(r, 30)).toBe("1 line breaks within 30 days, first on 14 Jan 2027 (23 days left). Run npx breakdate fix to fix the safe cases.");
    expect(failureFor(r, 365)).toMatch(/^2 lines break within 365 days, first on 14 Jan 2027/);
  });
  it("names the next date to come when other dates are already past", () => {
    const r = result([
      finding({ file: "a.py", date: "2023-03-23", daysLeft: -1370 }),
      finding({ file: "b.py", date: "2025-06-01", daysLeft: -569 }),
      finding({ file: "c.py" }),
      finding({ file: "d.py", date: "2027-01-20", daysLeft: 29 }),
    ]);
    expect(failureFor(r, 30)).toBe(
      "4 lines break within 30 days: 2 still to come, the next on 14 Jan 2027 (23 days left), and 2 already past their date. Run npx breakdate fix to fix the safe cases.",
    );
    expect(failureFor(result([finding({ daysLeft: -6 }), finding({ file: "b.py", date: "2026-01-01", daysLeft: -355 })]), 0)).toBe(
      "2 lines break within 0 days, already past since 1 Jan 2026. Run npx breakdate fix to fix the safe cases.",
    );
  });
});

describe("selectReported", () => {
  const near = finding({ file: "near.py", date: "2026-12-25", daysLeft: 3 });
  const mid = finding({ file: "mid.py" }); // 23 days
  const far = finding({ file: "far.py", date: "2027-06-01", daysLeft: 161 });
  const past = finding({ file: "past.py", date: "2026-01-01", daysLeft: -355 });
  const note = finding({ file: "note.py", severity: "changes" });

  it("keeps everything without within", () => {
    const r = selectReported(result([near, mid, far, past, note]));
    expect(r.hidden).toBe(0);
    expect(r.result.findings).toHaveLength(5);
  });
  it("hides dates after within, keeps past dates, and recounts earliest and byEvent", () => {
    const r = selectReported(result([mid, far, note]), 7);
    expect(r.result.findings).toEqual([]);
    expect(r.result.earliest).toBeUndefined();
    expect(r.hidden).toBe(3);
    const withPast = selectReported(result([past, mid]), 7);
    expect(withPast.result.findings.map((f) => f.file)).toEqual(["past.py"]);
    expect(withPast.result.earliest).toEqual({ date: "2026-01-01", daysLeft: -355, eventId: past.eventId });
    expect(withPast.result.byEvent).toEqual({ [past.eventId]: 1 });
  });
  it("always keeps lines that make fail-within fail, even when within is smaller", () => {
    // ACT-1: within 7d and fail-within 30d against a line 23 days out. The line must fail the step.
    const full = result([near, mid, far, note]);
    const r = selectReported(full, 7, 30);
    expect(r.result.findings.map((f) => f.file)).toEqual(["near.py", "mid.py"]);
    expect(r.hidden).toBe(2);
    expect(failureFor(r.result, 30)).toBe(failureFor(full, 30));
    expect(failureFor(r.result, 30)).toMatch(/^2 lines break within 30 days, first on 25 Dec 2026/);
    expect(computeOutputs(r.result)).toEqual({ "earliest-date": "2026-12-25", "days-left": "3", findings: "2", breaking: "2" });
  });
});

describe("renderSummary", () => {
  const base = { today: TODAY, dataAsOf: "2026-12-22", filesScanned: 3, filesSkipped: 1, prefix: "" };

  it("groups by date with days left, sources and a fix section", () => {
    const r = basicResult();
    const md = renderSummary(r, { ...base, plan: planAnnotations(r.findings) });
    expect(md).toContain("## Breakdate: 3 lines break, the first on 14 Jan 2027 (23 days left)");
    expect(md).toContain(
      "Checked 3 files on 22 Dec 2026 (UTC). Skipped 1 (vendored, build, lockfile, binary, large, ignored or docs). Break dates come from the Breakdate dataset as of 22 Dec 2026.",
    );
    expect(renderSummary(r, { ...base, filesSkipped: 0, plan: emptyPlan() })).toContain(
      "Checked 3 files on 22 Dec 2026 (UTC). Break dates come from",
    );
    // Text that was too large to read may hold a breaking line, so it is said, not only counted as skipped.
    expect(md).not.toContain("over 1 MB");
    expect(renderSummary(r, { ...base, filesSkipped: 3, tooLarge: 2, plan: emptyPlan() })).toContain(
      "large, ignored or docs). 2 text files over 1 MB were not scanned: `npx breakdate check` names them. Break dates come from",
    );
    expect(md).toContain("### 14 Jan 2027: 23 days left");
    expect(md).toContain("| What happens | Lines | Source |");
    expect(md).toContain("[Deprecations (OpenAI API docs)](https://developers.openai.com/api/docs/deprecations)");
    expect(md).toContain("<details><summary>5 lines on 14 Jan 2027</summary>");
    expect(md).toContain("| src/chat.py:7 | <code>gpt-4o</code> | breaks |");
    expect(md).toContain("### Fix it first");
    expect(md).not.toMatch(/[\u2013\u2014]/);
  });

  it("orders date sections and labels tracker dates", () => {
    const tracker: BreakEvent = {
      id: "x-tracker",
      kind: "model-retirement",
      provider: "examplecloud",
      title: "Example shuts down model-x",
      date: "2027-03-01",
      models: ["model-x"],
      confidence: "tracker",
      sources: [{ url: "https://example.com/list", title: "Community list", checkedOn: "2026-12-22" }],
      summary: "s",
    };
    const official: BreakEvent = { ...tracker, id: "x-official", title: "Example shuts down model-y", date: "2027-01-14", confidence: "official" };
    const events = new Map([tracker, official].map((e) => [e.id, e]));
    const r = result([
      finding({ eventId: "x-tracker", date: "2027-03-01", daysLeft: 69, confidence: "tracker", match: "model-x" }),
      finding({ eventId: "x-official", match: "model-y" }),
    ]);
    const md = renderSummary(r, { ...base, plan: emptyPlan(), eventFor: (id) => events.get(id) });
    const a = md.indexOf("### 14 Jan 2027: 23 days left");
    const b = md.indexOf("### 1 Mar 2027: 69 days left");
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(a);
    expect(md).toContain("| Example shuts down model-x (reported, check vendor) | 1 breaking | [Community list](https://example.com/list) |");
    expect(md).toContain("| Example shuts down model-y | 1 breaking |");
  });

  it("escapes cell text and refuses non-http links", () => {
    const evil: BreakEvent = {
      id: "evil",
      kind: "model-retirement",
      provider: "p",
      title: "A <b>bold</b> | title",
      date: "2027-01-14",
      confidence: "official",
      sources: [{ url: "javascript:alert(1)", title: "click", checkedOn: "2026-12-22" }],
      summary: "s",
    };
    const r = result([finding({ eventId: "evil", file: "a|b<c>.py", match: "<x>" })]);
    const md = renderSummary(r, { ...base, plan: emptyPlan(), eventFor: () => evil });
    expect(md).toContain("A &lt;b&gt;bold&lt;/b&gt; &#124; title");
    expect(md).not.toContain("javascript:");
    expect(md).toContain("a&#124;b&lt;c&gt;.py:1");
    expect(md).toContain("<code>&lt;x&gt;</code>");
    expect(cell("a\nb")).toBe("a b");
  });

  it("caps listed rows and says how many are left out", () => {
    const fs = Array.from({ length: 12 }, (_, i) => finding({ file: `f${String(i).padStart(2, "0")}.py` }));
    const md = renderSummary(result(fs), { ...base, plan: emptyPlan(), maxRows: 5 });
    expect(md.match(/\| f\d\d\.py:1 \|/g)).toHaveLength(5);
    expect(md).toContain("7 more lines not listed here.");
  });

  it("uses the prefix and links when given", () => {
    const md = renderSummary(result([finding()]), {
      ...base,
      prefix: "apps/api",
      plan: emptyPlan(),
      link: (p, l) => `https://github.com/o/r/blob/abc1234/${p}#L${l}`,
    });
    expect(md).toContain("[apps/api/src/a.py:1](https://github.com/o/r/blob/abc1234/apps/api/src/a.py#L1)");
  });

  it("lists the next date first and spends the row cap on it, before old past dates", () => {
    const fs = [
      ...Array.from({ length: 6 }, (_, i) => finding({ file: `old${i}.py`, date: "2023-03-23", daysLeft: -1370, eventId: "old" })),
      ...Array.from({ length: 2 }, (_, i) => finding({ file: `new${i}.py` })),
    ];
    const r = result(fs);
    const md = renderSummary(r, { ...base, plan: emptyPlan(), maxRows: 4 });
    expect(md).toContain("## Breakdate: 8 lines break, the next on 14 Jan 2027 (23 days left), 6 already past");
    expect(md.indexOf("### 14 Jan 2027: 23 days left")).toBeLessThan(md.indexOf("### 23 Mar 2023: 1370 days ago"));
    expect(md).toContain("| new0.py:1 |");
    expect(md).toContain("| new1.py:1 |");
    expect(md.match(/\| old\d\.py:1 \|/g)).toHaveLength(2);
    expect(md).toContain("4 more lines not listed here.");
    expect(dateSections(fs).map((s) => s.date)).toEqual(["2027-01-14", "2023-03-23"]);
  });

  it("says how many later lines within hides, and that failing lines stay listed", () => {
    const md = renderSummary(result([finding()]), { ...base, plan: emptyPlan(), within: 7, failWithin: 30, hidden: 3 });
    expect(md).toContain("Only dates within 7 days are listed, plus any already past and any that make this check fail. 3 later lines are not listed.");
    expect(md).toContain("**This check failed:** 1 line breaks within 30 days");
    expect(md).not.toContain("Nothing does yet");
    const one = renderSummary(result([]), { ...base, plan: emptyPlan(), within: 90, hidden: 1 });
    expect(one).toContain("Only dates within 90 days are listed, plus any already past. 1 later line is not listed.");
  });

  it("ends with the alerts tip when given, with or without findings", () => {
    const tip = alertsTip("https://breakdate.dev");
    expect(tip).toBe(
      "Watch this repo: get an email 30, 7 and 1 day before its first break date. Free for public repos: [https://breakdate.dev/alerts](https://breakdate.dev/alerts)",
    );
    const md = renderSummary(basicResult(), { ...base, plan: emptyPlan(), tip });
    expect(md.trimEnd().endsWith(tip)).toBe(true);
    expect(md.indexOf("### Fix it first")).toBeLessThan(md.indexOf(tip));
    expect(renderSummary(result([]), { ...base, plan: emptyPlan(), tip }).trimEnd().endsWith(tip)).toBe(true);
    expect(renderSummary(result([]), { ...base, plan: emptyPlan() })).not.toContain("breakdate.dev");
    expect(alertsTip("javascript:alert(1)")).not.toContain("](");
  });

  it("says when nothing breaks, and when the scan is partial or filtered", () => {
    const md = renderSummary(result([]), { ...base, plan: emptyPlan(), within: 90, failWithin: 30, truncated: true });
    expect(md).toContain("## Breakdate: no breaking lines found");
    expect(md).toContain("Only dates within 90 days are listed, plus any already past.");
    expect(md).toContain("This check fails when a line breaks within 30 days. Nothing does yet.");
    expect(md).toContain("**Partial scan.**");
    const notes = renderSummary(result([finding({ severity: "info" })]), { ...base, plan: emptyPlan() });
    expect(notes).toContain("## Breakdate: no breaking lines, 1 note");
  });
});

describe("logLines", () => {
  it("groups by date with the prefix", () => {
    const lines = logLines(basicResult(), "svc");
    expect(lines[0]).toBe("14 Jan 2027 (23 days left)");
    expect(lines).toContain("  svc/src/chat.py:7:16  breaks  gpt-4o  OpenAI shuts down gpt-4o");
    // Every finding is listed once.
    expect(lines.filter((l) => l.startsWith("  "))).toHaveLength(basicResult().findings.length);
  });
  it("lists dates to come before past dates", () => {
    const lines = logLines(result([finding({ file: "old.py", date: "2023-03-23", daysLeft: -1370 }), finding({ file: "new.py" })]), "");
    expect(lines.filter((l) => !l.startsWith("  "))).toEqual(["14 Jan 2027 (23 days left)", "23 Mar 2023 (1370 days ago)"]);
  });
});
