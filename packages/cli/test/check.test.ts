import { afterAll, describe, expect, test } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { ANSI, cleanup, copyFixture, runCli, TODAY } from "./helpers.js";

afterAll(cleanup);

const TIP = "Look after client apps? One dashboard and a monthly client report: https://breakdate.dev/for-freelancers";

describe("check: text output", () => {
  test("opens with the total line, then each upcoming date with its lines, code before config", async () => {
    const dir = copyFixture("basic");
    const r = await runCli(["check", "--today", TODAY], { cwd: dir });
    expect(r.code).toBe(0);
    const o = r.stdout;
    expect(o).not.toMatch(ANSI);
    const lines = o.trimEnd().split("\n");
    // The one-line total comes first; the tip stays last.
    expect(lines[0]).toMatch(/^7 findings in 6 files: 6 lines break, 1 line needs a change\. Next break: 6 Jan 2027 \(in 15 days\)\. 2 lines fixable with npx breakdate fix\. Scanned 8 files, skipped 1\.$/);
    expect(lines[lines.length - 1]).toBe(TIP);
    expect(lines[lines.length - 2]).toBe("Breakdate 0.1.0. Data as of 22 Dec 2026. Today is 22 Dec 2026.");
    expect(lines[lines.length - 3]).toBe("Run with --all to see every line.");
    // Dates in order, each with a distinct line count.
    const jan6 = o.indexOf("6 Jan 2027, 15 days left: 1 line breaks");
    const jan14 = o.indexOf("14 Jan 2027, 23 days left: 5 lines break");
    expect(jan6).toBeGreaterThan(0);
    expect(jan14).toBeGreaterThan(jan6);
    expect(o).toMatch(/app\/speech\.py:4:35\s+manual\s+tts-1 stops working/);
    expect(o).toMatch(/app\/chat\.py:8:16\s+fixable\s+gpt-4o stops working on 14 Jan 2027/);
    expect(o).toMatch(/app\/legacy_ft\.py:1:15\s+manual\s+This fine-tune of gpt-4o-mini-2024-07-18/);
    expect(o.indexOf("src/agent.ts:6:53")).toBeLessThan(o.indexOf("config/settings.yaml:2:10"));
    expect(o).toContain("  Source: https://developers.openai.com/api/docs/deprecations");
    // The temperature change is counted, not listed.
    expect(o).toContain("Changes in the next 90 days:\n  14 Jan 2027, 23 days left: 1 line needs a change (OpenAI shuts down gpt-4o)");
    expect(o).not.toContain("app/chat.py:10:9");
    expect(o).not.toContain("README.md");
    expect(lines.length).toBeLessThanOrEqual(22);
    expect(o).not.toMatch(/[\u2013\u2014]/);
  });

  test("--all lists every finding grouped by date with provider, fix label and source, total at the end", async () => {
    const dir = copyFixture("basic");
    const r = await runCli(["check", "--today", TODAY, "--all"], { cwd: dir });
    expect(r.code).toBe(0);
    const o = r.stdout;
    expect(o.startsWith("Breakdate 0.1.0. Data as of 22 Dec 2026. Today is 22 Dec 2026.\n")).toBe(true);
    const jan6 = o.indexOf("6 Jan 2027, 15 days left");
    const jan14 = o.indexOf("14 Jan 2027, 23 days left");
    expect(jan6).toBeGreaterThan(-1);
    expect(jan14).toBeGreaterThan(jan6);
    // The title already names OpenAI, so the tag does not repeat it.
    expect(o).toContain("OpenAI shuts down gpt-4o (official)");
    expect(o).not.toContain("(OpenAI, official)");
    expect(o).toMatch(/app\/chat\.py:8:16\s+breaks\s+fixable\s+gpt-4o stops working on 14 Jan 2027/);
    expect(o).toMatch(/app\/chat\.py:10:9\s+changes\s+fixable\s+temperature is rejected/);
    expect(o).toMatch(/app\/speech\.py:4:35\s+breaks\s+manual\s+tts-1 stops working/);
    expect(o).toContain("Source: https://developers.openai.com/api/docs/deprecations");
    expect(o).not.toContain("README.md");
    expect(o).not.toContain("Run with --all");
    const lines = o.trimEnd().split("\n");
    expect(lines[lines.length - 1]).toBe(TIP);
    expect(lines[lines.length - 2]).toMatch(/^\d+ findings in \d+ files: \d+ lines break, 1 line needs a change\. Next break: 6 Jan 2027 \(in 15 days\)\..* Scanned \d+ files, skipped \d+\.$/);
  });

  test("--include-docs adds Markdown files", async () => {
    const dir = copyFixture("basic");
    const r = await runCli(["check", "--today", TODAY, "--include-docs", "--all"], { cwd: dir });
    expect(r.stdout).toContain("README.md:3:");
  });

  test("--quiet prints only the total line and no tip", async () => {
    const dir = copyFixture("basic");
    const r = await runCli(["check", "--today", TODAY, "--quiet"], { cwd: dir });
    expect(r.stdout.trimEnd().split("\n")).toHaveLength(1);
    expect(r.stdout).not.toContain(TIP);
  });

  test("BREAKDATE_NO_TIPS=1 hides the tip", async () => {
    const dir = copyFixture("basic");
    const r = await runCli(["check", "--today", TODAY], { cwd: dir, env: { BREAKDATE_NO_TIPS: "1" } });
    expect(r.stdout).not.toContain("Look after client apps");
  });

  test("BREAKDATE_SITE_URL changes the tip link", async () => {
    const dir = copyFixture("clean");
    const r = await runCli(["check", "--today", TODAY], { cwd: dir, env: { BREAKDATE_SITE_URL: "https://staging.example.test/" } });
    expect(r.stdout).toContain("monthly client report: https://staging.example.test/for-freelancers");
  });

  test("colour only on a TTY, and never with NO_COLOR or --no-color", async () => {
    const dir = copyFixture("basic");
    expect((await runCli(["check", "--today", TODAY], { cwd: dir, stdoutTTY: true })).stdout).toMatch(ANSI);
    expect((await runCli(["check", "--today", TODAY], { cwd: dir, stdoutTTY: true, env: { NO_COLOR: "1" } })).stdout).not.toMatch(ANSI);
    expect((await runCli(["check", "--today", TODAY, "--no-color"], { cwd: dir, stdoutTTY: true })).stdout).not.toMatch(ANSI);
  });

  test("clean project says so", async () => {
    const dir = copyFixture("clean");
    const r = await runCli(["check", "--today", TODAY], { cwd: dir });
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/No breaking lines found\. Scanned 1 file, skipped 1\./);
  });

  test("paths are shown relative to the working directory when scanning a subfolder", async () => {
    const dir = copyFixture("basic");
    const r = await runCli(["check", "app", "--today", TODAY], { cwd: dir });
    expect(r.stdout).toContain("app/chat.py:8:16");
    const json = JSON.parse((await runCli(["check", "app", "--today", TODAY, "--json"], { cwd: dir })).stdout);
    expect(json.root).toBe("app");
    expect(json.findings.every((f: { file: string }) => f.file.startsWith("app/"))).toBe(true);
  });

  test("a single file can be checked", async () => {
    const dir = copyFixture("basic");
    const r = await runCli(["check", "app/speech.py", "--today", TODAY, "--json"], { cwd: dir });
    const json = JSON.parse(r.stdout);
    expect(json.findings.map((f: { file: string }) => f.file)).toEqual(["app/speech.py"]);
  });

  test("--within hides later findings and says how many", async () => {
    const dir = copyFixture("basic");
    const r = await runCli(["check", "--today", TODAY, "--within", "20d"], { cwd: dir });
    expect(r.stdout).toContain("6 Jan 2027");
    expect(r.stdout).not.toContain("14 Jan 2027, 23 days left");
    expect(r.stdout).toMatch(/\d+ more findings? after the --within window/);
  });

  test("past events are always shown, even with --within", async () => {
    const dir = copyFixture("basic");
    const r = await runCli(["check", "--today", "2027-02-01", "--within", "0", "--json"], { cwd: dir });
    const json = JSON.parse(r.stdout);
    expect(json.findings.length).toBeGreaterThan(0);
    expect(json.findings.every((f: { daysLeft: number }) => f.daysLeft <= 0)).toBe(true);
  });
});

describe("check: exit codes", () => {
  test("--fail-within exits 1 when a breaking finding is due inside the window", async () => {
    const dir = copyFixture("basic");
    const r = await runCli(["check", "--today", TODAY, "--fail-within", "30d"], { cwd: dir });
    expect(r.code).toBe(1);
    expect(r.stdout).toMatch(/--fail-within 30d: \d+ breaking lines are due within 30 days or already past\. Exit code 1\./);
  });

  test("--fail-within exits 0 when nothing breaks inside the window", async () => {
    const dir = copyFixture("basic");
    const r = await runCli(["check", "--today", TODAY, "--fail-within", "14"], { cwd: dir });
    expect(r.code).toBe(0);
  });

  test("the window edge counts: 15 days left fails --fail-within 15", async () => {
    const dir = copyFixture("basic");
    expect((await runCli(["check", "--today", TODAY, "--fail-within", "15", "--quiet"], { cwd: dir })).code).toBe(1);
  });

  test("past breaks fail --fail-within 0", async () => {
    const dir = copyFixture("basic");
    expect((await runCli(["check", "--today", "2027-03-01", "--fail-within", "0", "--quiet"], { cwd: dir })).code).toBe(1);
  });

  test("failing findings are shown even when --within would hide them", async () => {
    const dir = copyFixture("basic");
    const r = await runCli(["check", "--today", TODAY, "--within", "1", "--fail-within", "30", "--json"], { cwd: dir });
    expect(r.code).toBe(1);
    const json = JSON.parse(r.stdout);
    expect(json.findings.some((f: { daysLeft: number }) => f.daysLeft === 23)).toBe(true);
    expect(r.stderr).toMatch(/--fail-within/);
  });

  test("clean project passes --fail-within", async () => {
    const dir = copyFixture("clean");
    expect((await runCli(["check", "--today", TODAY, "--fail-within", "3650"], { cwd: dir })).code).toBe(0);
  });

  test.each([
    [["check", "--bogus"], /Unknown option --bogus/],
    [["check", "--within", "soon"], /--within needs a number of days/],
    [["check", "--json", "--sarif"], /Pick one output format/],
    [["check", "--today", "2026-13-01"], /YYYY-MM-DD/],
    [["check", "no/such/folder"], /No such file or folder/],
    [["check", "a", "b"], /takes one path/],
    [["chek"], /Did you mean breakdate check\?/],
    [["--json"], /Put options after a command/],
  ])("usage error %j exits 2", async (argv, msg) => {
    const dir = copyFixture("clean");
    const r = await runCli(argv, { cwd: dir });
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(msg);
    expect(r.stdout).toBe("");
  });
});

describe("check: JSON", () => {
  test("stable shape with schemaVersion", async () => {
    const dir = copyFixture("basic");
    const r = await runCli(["check", "--today", TODAY, "--json", "--fail-within", "30d"], { cwd: dir });
    expect(r.code).toBe(1);
    const j = JSON.parse(r.stdout);
    expect(Object.keys(j)).toEqual(["schemaVersion", "tool", "today", "root", "options", "summary", "events", "findings"]);
    expect(j.schemaVersion).toBe(1);
    expect(j.tool).toMatchObject({ name: "breakdate" });
    expect(j.tool.dataAsOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(j.today).toBe(TODAY);
    expect(j.root).toBe(".");
    expect(j.options).toEqual({ withinDays: null, failWithinDays: 30, includeDocs: false, ignore: [] });
    expect(j.summary.failWithin).toMatchObject({ days: 30, failed: true });
    expect(j.summary.earliest).toMatchObject({ date: "2027-01-06", daysLeft: 15 });
    const f = j.findings.find((x: { file: string; ruleId: string }) => x.file === "app/chat.py" && x.ruleId === "model-id");
    expect(Object.keys(f)).toEqual([
      "file", "line", "column", "endColumn", "match", "ruleId", "eventId", "severity", "date", "daysLeft", "fixable",
      "confidence", "context", "model", "replacement", "fineTune", "message", "docsUrl", "sourceUrl", "failing", "check",
    ]);
    expect(f).toMatchObject({ line: 8, column: 16, endColumn: 22, match: "gpt-4o", fixable: true, replacement: "gpt-6-luna", failing: true });
    expect(j.events[0]).toMatchObject({ date: "2027-01-06", provider: "openai" });
    expect(j.events[0].sources[0].url).toMatch(/^https:\/\//);
    // JSON never carries the tip.
    expect(r.stdout).not.toContain("Look after client apps");
  });

  test("--ignore skips matching paths", async () => {
    const dir = copyFixture("basic");
    const r = await runCli(["check", "--today", TODAY, "--json", "--ignore", "app/**", "--ignore", "*.yaml"], { cwd: dir });
    const j = JSON.parse(r.stdout);
    expect(j.findings.some((f: { file: string }) => f.file.startsWith("app/") || f.file.endsWith(".yaml"))).toBe(false);
    expect(j.findings.length).toBeGreaterThan(0);
    expect(j.options.ignore).toEqual(["app/**", "*.yaml"]);
  });
});

describe("check: lines with no call in sight", () => {
  test("a short list of their own, never counted as breaks", async () => {
    const dir = copyFixture("basic");
    fs.writeFileSync(path.join(dir, "names.py"), Array.from({ length: 7 }, (_, i) => `N${i} = pick("gpt-4o")\n`).join(""));
    const before = await runCli(["check", "--today", TODAY, "--json", "--ignore", "names.py"], { cwd: dir });
    const after = await runCli(["check", "--today", TODAY, "--json"], { cwd: dir });
    const [a, b] = [JSON.parse(before.stdout), JSON.parse(after.stdout)];
    expect(b.summary.breakLines).toBe(a.summary.breakLines);
    const rows = b.findings.filter((x: { check: boolean }) => x.check);
    expect(rows).toHaveLength(7);
    expect(rows.every((x: { severity: string; failing: boolean; fixable: boolean }) => x.severity === "info" && !x.failing && !x.fixable)).toBe(true);
    const text = (await runCli(["check", "--today", TODAY], { cwd: dir })).stdout;
    expect(text).toContain("7 lines to check yourself");
    expect(text).toContain("Check these yourself (7 lines). Breakdate cannot see a call that uses these names, so they are not counted as breaks:");
    expect(text).toContain("names.py:1:12  gpt-4o, ends 14 Jan 2027");
    expect(text).toContain("  and 2 more");
    expect(text.split("\n").filter((l) => /names\.py/.test(l))).toHaveLength(5);
  });
});

describe("check: Markdown", () => {
  test("headline, date sections, table rows, footer, no tip", async () => {
    const dir = copyFixture("basic");
    const r = await runCli(["check", "--today", TODAY, "--markdown", "--fail-within", "30"], { cwd: dir });
    const md = r.stdout;
    expect(md.startsWith("### Breakdate report\n")).toBe(true);
    expect(md).toMatch(/\*\*\d+ lines break/);
    expect(md).toContain("> [!WARNING]");
    expect(md).toContain("#### 6 Jan 2027 (15 days left)");
    expect(md).toContain("| Provider | What breaks | Where | Fix | Source |");
    expect(md).toMatch(/\| OpenAI \| gpt-4o stops working on 14 Jan 2027 \(23 days\)\. Replace with gpt-6-luna\. \| `app\/chat\.py:8:16` \| Auto \| \[Deprecations \(OpenAI API docs\)\]\(https:\/\/developers\.openai\.com\/api\/docs\/deprecations\) \|/);
    expect(md).toContain("<sub>Breakdate ");
    expect(md).not.toContain("Look after client apps");
    expect(r.code).toBe(1);
  });

  test("escapes table-breaking characters in paths", async () => {
    const dir = copyFixture("clean");
    fs.mkdirSync(path.join(dir, "we|ird"));
    fs.writeFileSync(path.join(dir, "we|ird", "a.py"), 'client.chat.completions.create(model="gpt-4o", messages=m)\n');
    const r = await runCli(["check", "--today", TODAY, "--markdown"], { cwd: dir });
    expect(r.stdout).toContain("`we\\|ird/a.py:1:39`");
  });
});

describe("check: settings from the environment", () => {
  test("a BREAKDATE_SITE_URL without a scheme warns once and never changes the exit code", async () => {
    const dir = copyFixture("basic");
    const r = await runCli(["check", "--today", TODAY, "--fail-within", "30d"], { cwd: dir, env: { BREAKDATE_SITE_URL: "breakdate.dev" } });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('BREAKDATE_SITE_URL must be a full URL like https://breakdate.dev. Got "breakdate.dev". Using https://breakdate.dev for the tip.');
    expect(r.stderr.trim().split("\n")).toHaveLength(1);
    expect(r.stdout.trimEnd().endsWith(TIP)).toBe(true);
    const clean = await runCli(["check", "--today", TODAY], { cwd: copyFixture("clean"), env: { BREAKDATE_SITE_URL: "breakdate.dev" } });
    expect(clean.code).toBe(0);
  });

  test("the tip points at the page for client work and promises no alerts", async () => {
    const r = await runCli(["check", "--today", TODAY], { cwd: copyFixture("clean") });
    expect(r.stdout).toContain("https://breakdate.dev/for-freelancers");
    expect(r.stdout).not.toMatch(/alert/i);
  });

  test("BREAKDATE_TODAY sets today when --today is not given; --today wins", async () => {
    const dir = copyFixture("basic");
    const j = JSON.parse((await runCli(["check", "--json"], { cwd: dir, env: { BREAKDATE_TODAY: "2027-01-10" } })).stdout);
    expect(j.today).toBe("2027-01-10");
    const k = JSON.parse((await runCli(["check", "--json", "--today", TODAY], { cwd: dir, env: { BREAKDATE_TODAY: "2027-01-10" } })).stdout);
    expect(k.today).toBe(TODAY);
    const bad = await runCli(["check"], { cwd: dir, env: { BREAKDATE_TODAY: "soon" } });
    expect(bad.code).toBe(2);
    expect(bad.stderr).toContain("BREAKDATE_TODAY needs a date written as YYYY-MM-DD");
  });

  test("--json findings carry the fields the agent skill reads, and summary.next", async () => {
    const dir = copyFixture("basic");
    const j = JSON.parse((await runCli(["check", "--today", TODAY, "--json"], { cwd: dir })).stdout);
    for (const f of j.findings) {
      for (const k of ["file", "line", "column", "match", "date", "daysLeft", "severity", "fixable", "confidence", "message", "docsUrl"]) expect(f).toHaveProperty(k);
    }
    expect(j.summary.next).toMatchObject({ date: "2027-01-06", daysLeft: 15 });
    expect(j.summary.skippedBy.docs).toBeGreaterThan(0);
    expect(j.summary.skippedBy).toEqual({ ignored: expect.any(Number), docs: expect.any(Number), binary: 0, tooLarge: 0, notUtf8: 0, unreadable: 0, overLimit: 0, other: expect.any(Number) });
  });
});
