import { afterAll, describe, expect, test } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import type { Finding, ScanResult } from "@breakdate/core";
import { renderHuman, totalLine } from "../src/report/human.js";
import { MARKDOWN_MAX_CHARS, renderMarkdown } from "../src/report/markdown.js";
import { buildReport } from "../src/report/model.js";
import { checkJson } from "../src/report/json.js";
import { makeColors } from "../src/color.js";
import { providerName, titleNamesProvider } from "../src/util.js";
import { cleanup, copyFixture, runCli, TODAY } from "./helpers.js";

afterAll(cleanup);

const NOW = "2026-12-22";

function finding(i: number, date: string, daysLeft: number, eventId: string, model: string): Finding {
  return {
    ruleId: "model-id",
    eventId,
    file: `src/module_${String(i).padStart(4, "0")}/token_table_for_old_models.py`,
    line: 10 + i,
    column: 5,
    match: model,
    model,
    date,
    daysLeft,
    severity: "breaks",
    context: "code",
    message: `${model} stopped working on ${date}. Replace it with a current model before the next release goes out.`,
    fixable: false,
    confidence: "official",
  };
}

function scanResult(findings: Finding[]): ScanResult {
  return { findings, filesScanned: findings.length, filesSkipped: 0, byEvent: {} };
}

function report(findings: Finding[]) {
  return buildReport(scanResult(findings), {
    today: NOW,
    root: ".",
    rootDir: "/tmp/project",
    prefix: "",
    includeDocs: false,
    ignore: [],
    filesSkippedBeforeScan: 0,
  });
}

/** 400 past findings over 40 old events, then 5 findings on 14 Jan 2027. */
function bigRepo(): Finding[] {
  const out: Finding[] = [];
  for (let i = 0; i < 400; i++) {
    const ev = i % 40;
    const month = String((ev % 12) + 1).padStart(2, "0");
    const year = 2023 + Math.floor(ev / 12);
    out.push(finding(i, `${year}-${month}-15`, -(400 - ev), `old-event-${String(ev).padStart(2, "0")}`, `old-model-${ev}`));
  }
  for (let i = 0; i < 5; i++) out.push(finding(1000 + i, "2027-01-14", 23, "openai-2027-01-14-gpt-4o", "gpt-4o"));
  return out;
}

describe("Markdown: upcoming dates come first", () => {
  test("400 past findings never push the next break date out of the comment", () => {
    const md = renderMarkdown(report(bigRepo()));
    expect(md.length).toBeLessThanOrEqual(MARKDOWN_MAX_CHARS);
    // The headline names the next break, not the oldest past date.
    expect(md).toMatch(/Next break: 14 Jan 2027 \(in 23 days\)\./);
    expect(md).toMatch(/400 lines break on dates already past \(oldest: 15 Jan 2023\)\./);
    // Every upcoming row is shown, before anything past.
    const upcoming = md.indexOf("#### 14 Jan 2027 (23 days left)");
    const past = md.indexOf("#### Already past");
    expect(upcoming).toBeGreaterThan(-1);
    expect(past).toBeGreaterThan(upcoming);
    expect(md.match(/gpt-4o stopped working/g)).toHaveLength(5);
    // Past dates collapse into one row per event: 40 events, with line counts.
    expect(md).toContain("| Date | Provider | What | Lines | First line | Source |");
    expect(md.match(/^\| \d{1,2} [A-Z][a-z]{2} 20\d\d \| /gm)!.length).toBe(40);
    expect(md).toContain("_400 lines in all. Run `npx breakdate check --all` for every line._");
    expect(md).not.toMatch(/[\u2013\u2014]/);
  });

  test("past dates are listed newest first", () => {
    const md = renderMarkdown(report(bigRepo()));
    const rows = md.split("\n").filter((l) => /^\| \d{1,2} [A-Z][a-z]{2} 20\d\d \| /.test(l));
    const years = rows.map((r) => Number(/ (20\d\d) \|/.exec(r)![1]));
    expect(years[0]).toBe(2026);
    expect(years[years.length - 1]).toBe(2023);
  });

  test("when everything fits, past dates are shown in full after the upcoming ones", () => {
    const small = [finding(1, "2025-06-01", -569, "old-a", "old-a"), finding(2, "2027-01-14", 23, "openai-2027-01-14-gpt-4o", "gpt-4o")];
    const md = renderMarkdown(report(small));
    const up = md.indexOf("#### 14 Jan 2027");
    const pastHead = md.indexOf("#### Already past");
    const pastDate = md.indexOf("##### 1 Jun 2025 (already past, 569 days ago)");
    expect(up).toBeGreaterThan(-1);
    expect(pastHead).toBeGreaterThan(up);
    expect(pastDate).toBeGreaterThan(pastHead);
    expect(md).toContain("old-a stopped working");
  });

  test("a huge upcoming list is cut with a count, and stays under the limit", () => {
    const many = Array.from({ length: 900 }, (_, i) => finding(i, "2027-01-14", 23, "openai-2027-01-14-gpt-4o", "gpt-4o"));
    const md = renderMarkdown(report(many));
    expect(md.length).toBeLessThanOrEqual(MARKDOWN_MAX_CHARS);
    expect(md).toMatch(/_Showing \d+ upcoming findings of 900\. Run `npx breakdate check --all` for the full list\._/);
  });
});

describe("summary: next break and past breaks", () => {
  test("next is the earliest breaking date still to come; earliest stays the oldest", () => {
    const r = report(bigRepo());
    expect(r.summary.next).toEqual({ date: "2027-01-14", daysLeft: 23, eventId: "openai-2027-01-14-gpt-4o", lines: 5, confidence: "official" });
    expect(r.summary.earliest?.date).toBe("2023-01-15");
    expect(r.summary.pastBreaks).toBe(400);
    const line = totalLine(r);
    expect(line.indexOf("Next break: 14 Jan 2027")).toBeLessThan(line.indexOf("already past"));
  });

  test("no next break when everything is past", () => {
    const r = report([finding(1, "2025-06-01", -569, "old-a", "old-a")]);
    expect(r.summary.next).toBeUndefined();
    expect(totalLine(r)).toContain("1 line breaks on dates already past (oldest: 1 Jun 2025).");
  });

  test("lines break, line needs a change: the verb agrees with the count", () => {
    const one = report([finding(1, "2027-01-14", 23, "e", "gpt-4o")]);
    expect(totalLine(one)).toContain("1 line breaks.");
    const two = report([finding(1, "2027-01-14", 23, "e", "gpt-4o"), finding(2, "2027-01-14", 23, "e", "gpt-4o")]);
    expect(totalLine(two)).toContain("2 lines break.");
  });
});

describe("summary: distinct lines and tracker dates", () => {
  test("N lines break counts distinct file:line, not findings", () => {
    // A serverless.yml line with two Lambda events is one line.
    const a = { ...finding(1, "2027-07-29", 219, "aws-lambda-create", "nodejs16.x"), file: "serverless.yml", line: 4 };
    const b = { ...finding(1, "2027-08-31", 252, "aws-lambda-update", "nodejs16.x"), file: "serverless.yml", line: 4 };
    const r = report([a, b]);
    expect(r.summary.breaks).toBe(2);
    expect(r.summary.breakLines).toBe(1);
    expect(totalLine(r)).toContain("1 line breaks.");
    expect(totalLine(r)).not.toContain("2 lines break");
    const j = checkJson(r) as { summary: Record<string, unknown> };
    expect(j.summary.breaks).toBe(2);
    expect(j.summary.breakLines).toBe(1);
    expect(j.summary.pastBreakLines).toBe(0);
  });

  test("past breaks are counted by line too", () => {
    const a = { ...finding(1, "2025-06-01", -569, "old-a", "old-a"), file: "x.py", line: 3 };
    const b = { ...finding(1, "2025-06-01", -569, "old-b", "old-b"), file: "x.py", line: 3 };
    const r = report([a, b]);
    expect(r.summary.pastBreaks).toBe(2);
    expect(r.summary.pastBreakLines).toBe(1);
    expect(totalLine(r)).toContain("1 line breaks on dates already past (oldest: 1 Jun 2025).");
  });

  test("a tracker next date says reported, check vendor, and JSON next has a confidence field", () => {
    const tracker = { ...finding(1, "2026-12-24", 2, "reported-x", "abl-model"), confidence: "tracker" as const };
    const official = finding(2, "2027-01-14", 23, "openai-2027-01-14-gpt-4o", "gpt-4o");
    const r = report([tracker, official]);
    expect(r.summary.next).toMatchObject({ date: "2026-12-24", confidence: "tracker" });
    const line = totalLine(r);
    expect(line).toContain("Next break: 24 Dec 2026 (in 2 days, reported, check vendor).");
    expect(line).toContain("Next official date: 14 Jan 2027 (in 23 days).");
    const j = checkJson(r) as { summary: { next: Record<string, unknown>; nextOfficial: Record<string, unknown> } };
    expect(j.summary.next.confidence).toBe("tracker");
    expect(j.summary.nextOfficial).toMatchObject({ date: "2027-01-14", confidence: "official" });
  });

  test("an official next date has no label", () => {
    const r = report([finding(2, "2027-01-14", 23, "openai-2027-01-14-gpt-4o", "gpt-4o")]);
    expect(r.summary.next?.confidence).toBe("official");
    expect(totalLine(r)).toContain("Next break: 14 Jan 2027 (in 23 days).");
    expect(totalLine(r)).not.toContain("reported");
  });
});

describe("skipped files are named", () => {
  test("a file too large to scan is listed in the text footer and the JSON", async () => {
    const dir = copyFixture("clean");
    const big = 'client.chat.completions.create(model="gpt-4o", messages=m)\n'.repeat(20_000);
    fs.writeFileSync(path.join(dir, "big.py"), big);
    const r = await runCli(["check", "--today", TODAY], { cwd: dir, env: { BREAKDATE_NO_TIPS: "1" } });
    expect(r.stdout).toContain("Not scanned, check by hand: big.py (over 1 MB of text).");
    const j = JSON.parse((await runCli(["check", "--today", TODAY, "--json"], { cwd: dir })).stdout);
    expect(j.summary.skippedBy).toMatchObject({ tooLarge: 1 });
    expect(j.summary.notScanned).toEqual([{ file: "big.py", reason: "too-large" }]);
    expect(j.summary.truncated).toBe(false);
    const md = (await runCli(["check", "--today", TODAY, "--markdown"], { cwd: dir })).stdout;
    expect(md).toContain("Not scanned, check by hand: big.py (over 1 MB of text).");
  });

  test("files that are not UTF-8 are still scanned by check", async () => {
    const dir = copyFixture("clean");
    // Latin-1 text with an e acute, then a model call.
    const bytes = Buffer.concat([Buffer.from("# caf"), Buffer.from([0xe9]), Buffer.from('\nclient.chat.completions.create(model="gpt-4o", messages=m)\n')]);
    fs.writeFileSync(path.join(dir, "latin1.py"), bytes);
    const j = JSON.parse((await runCli(["check", "--today", TODAY, "--json"], { cwd: dir })).stdout);
    expect(j.findings.some((f: { file: string }) => f.file === "latin1.py")).toBe(true);
    // The fixer never rewrites it, and says so.
    const fx = await runCli(["fix", "--today", TODAY, "--write"], { cwd: dir });
    expect(fx.stdout).toContain("Not read, so not fixed. Check these by hand: latin1.py (not UTF-8).");
    expect(fs.readFileSync(path.join(dir, "latin1.py")).equals(bytes)).toBe(true);
  });
});

describe("text report wording", () => {
  test("the event tag does not repeat a provider the title already names", () => {
    expect(titleNamesProvider("OpenAI shut down o1-mini", "openai")).toBe(true);
    expect(titleNamesProvider("Reported: Cohere retires parse-v5.0", "cohere")).toBe(true);
    expect(titleNamesProvider("Amazon Bedrock retired 5 Meta models", "aws-bedrock")).toBe(true);
    expect(titleNamesProvider("Opsgenie shuts down", "atlassian")).toBe(false);
    expect(titleNamesProvider("Gemini API shut down gemini-1.5-pro", "google")).toBe(false);
    const r = report([{ ...finding(1, "2027-01-14", 23, "openai-2027-01-14-gpt-4o", "gpt-4o") }]);
    // Event headings with their tag are part of the full listing (--all).
    const text = renderHuman(r, makeColors(false), { all: true });
    expect(text).toContain("OpenAI shuts down gpt-4o (official)");
  });

  test("every provider in the dataset has a display name, never a raw slug", async () => {
    const { events } = await import("@breakdate/data");
    for (const p of new Set(events.map((e) => e.provider))) {
      const name = providerName(p);
      expect(name, p).not.toBe(p);
      expect(name[0], p).toBe(name[0]!.toUpperCase());
    }
    expect(providerName("abliteration")).toBe("Abliteration");
    expect(providerName("gadget")).toBe("Gadget");
    expect(providerName("instant")).toBe("Instant");
    expect(providerName("some-new-vendor")).toBe("Some New Vendor");
  });
});
