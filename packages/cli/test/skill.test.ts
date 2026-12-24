// Checks for the agent skill in skill/ (not a workspace package). They live with the CLI because the skill
// drives the CLI: the summary script in SKILL.md reads `breakdate check --json`, and every flag it names
// must exist. Test files must not go in skill/ itself: `npx skills add` copies that whole folder into the
// user's repo, where their test runner could pick them up.
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { LUNA_DOCS_URL, LUNA_EFFORTS, LUNA_MODEL, SDK_MIN } from "@breakdate/core";
import { events, getEvent } from "@breakdate/data";
import { afterAll, describe, expect, it } from "vitest";
import { COMMAND_HELP, MAIN_HELP } from "../src/help.js";
import { cleanup, runCli, tmpDir, TODAY } from "./helpers.js";

afterAll(cleanup);

const SKILL_DIR = realpathSync(fileURLToPath(new URL("../../../skill/", import.meta.url)));
const ROOT = dirname(SKILL_DIR);
const skill = readFileSync(join(SKILL_DIR, "SKILL.md"), "utf8");
const readme = readFileSync(join(SKILL_DIR, "README.md"), "utf8");

function frontMatter(text: string): Record<string, string> {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!m) return {};
  const out: Record<string, string> = {};
  for (const line of m[1]!.split("\n")) {
    const i = line.indexOf(":");
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

const shBlocks = [...skill.matchAll(/```sh\n([\s\S]*?)```/g)].map((m) => m[1]!);

/** The shell command after the pipe in the first sh block that pipes `needle` into node. */
function pipedCommand(needle: string): string {
  const block = shBlocks.find((b) => b.includes(`${needle} | node -e '`));
  if (!block) throw new Error(`No sh block pipes "${needle}" into node -e`);
  return block.slice(block.indexOf("node -e '")).trim();
}

const SUMMARY_CMD = pipedCommand("breakdate@0 check --json");
const SUMMARY_JS = SUMMARY_CMD.slice("node -e '".length, SUMMARY_CMD.lastIndexOf("'"));
const DIFF_CMD = pipedCommand("breakdate@0 fix --json");

function summary(input: string, group?: string): { code: number | null; out: string; err: string } {
  const r = spawnSync(process.execPath, ["-e", SUMMARY_JS, ...(group ? [group] : [])], { input, encoding: "utf8" });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

function sh(command: string, input: string): { code: number | null; out: string; err: string } {
  const r = spawnSync("sh", ["-c", command], { input, encoding: "utf8" });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

/** A finding as `check --json` prints it, with defaults for the fields a test does not care about. */
function finding(o: Record<string, unknown>): Record<string, unknown> {
  return {
    file: "app/x.py",
    line: 1,
    column: 1,
    match: "gpt-4o",
    severity: "breaks",
    date: "2027-01-14",
    daysLeft: 23,
    context: "code",
    fixable: false,
    fineTune: false,
    replacement: null,
    confidence: "official",
    message: "m",
    docsUrl: "https://example.com/docs",
    ...o,
  };
}

/** One finding (or two) per group A to G. Next break: claude-x in 9 days. One already past. */
const HAND = JSON.stringify({
  schemaVersion: 1,
  events: [
    { id: "o-luna", provider: "openai" },
    { id: "o-old", provider: "openai" },
    { id: "az", provider: "azure-openai" },
    { id: "an", provider: "anthropic" },
    { id: "price", provider: "some-service" },
  ],
  findings: [
    finding({ file: "app/chat.py", line: 3, eventId: "o-luna", replacement: "gpt-6-luna" }),
    finding({ file: "app/chat.py", line: 3, match: "temperature", severity: "changes", eventId: "o-luna", replacement: "gpt-6-luna" }),
    finding({ file: "app/ft.py", match: "ft:gpt-4o-mini-2024-07-18:acme::x1", fineTune: true, eventId: "o-luna", replacement: "gpt-6-luna" }),
    finding({ file: "app/azure.py", line: 5, eventId: "az", replacement: "gpt-6-luna", date: "2027-04-14", daysLeft: 113 }),
    finding({ file: "app/claude.py", line: 9, match: "claude-x", eventId: "an", replacement: "claude-y", date: "2026-12-31", daysLeft: 9, docsUrl: "https://example.com/claude" }),
    finding({ file: "app/old.py", line: 2, match: "gpt-4.5-preview", eventId: "o-old", date: "2025-07-14", daysLeft: -526 }),
    finding({ file: "tests/test_chat.py", line: 4, match: "gpt-4o-mini", context: "test", eventId: "o-luna", replacement: "gpt-6-luna" }),
    finding({ file: "app/chat.py", line: 1, severity: "info", eventId: "az", date: "2027-04-14", daysLeft: 113 }),
    finding({ file: "app/pricing.py", line: 7, match: "plan", severity: "changes", eventId: "price", date: "2027-02-01", daysLeft: 41 }),
  ],
});

const GROUP_LINES = [
  "A gpt-6-luna: 2",
  "B fine-tunes: 1",
  "C Azure: 1",
  "D other models: 1",
  "E already past: 1",
  "F tests and fixtures: 1",
  "G notes and price changes: 2",
];

describe("skill/SKILL.md", () => {
  const fm = frontMatter(skill);

  it("has front matter with a name and a description that says when to use it", () => {
    expect(fm.name).toBe("breakdate");
    expect(fm.name).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    const d = fm.description ?? "";
    expect(d.length).toBeGreaterThan(50);
    expect(d.length).toBeLessThanOrEqual(1024);
    for (const term of ["shutdown", "deprecation", "model_not_found", "gpt-4o", "gpt-4.1", "upgrading"]) expect(d).toContain(term);
  });

  it("walks through the package check, check, dry run, write, manual steps, re-check and tests", () => {
    const order = [
      "npm view breakdate@0 repository.url",
      "npx --yes breakdate@0 check --json",
      "npx --yes breakdate@0 fix\n",
      "npx --yes breakdate@0 fix --write\n",
      "### 4. Handle each manual step",
      "### 5. Check again",
      "### 6. Run the project's tests",
    ].map((s) => skill.indexOf(s));
    for (const i of order) expect(i).toBeGreaterThan(0);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(skill).toContain("Never commit to or push the default branch");
  });

  it("pins every npx run of breakdate to the 0.x releases and checks the package first", () => {
    for (const [name, text] of [["SKILL.md", skill], ["README.md", readme]] as const) {
      expect(text.match(/npx(?:\s+--yes)?\s+breakdate(?!@0\b)(?=[\s`])/g), name).toBeNull();
    }
    expect(skill).toContain("github.com/lumooo-labs/breakdate");
    expect(skill).toMatch(/If npm says 404 or prints anything else, stop/);
  });

  it("only names commands and flags the CLI has", () => {
    const help = [MAIN_HELP, ...Object.values(COMMAND_HELP)].join("\n");
    const used = new Set<string>();
    for (const line of skill.split("\n")) {
      const m = /npx --yes breakdate@0 ([a-z]+)/.exec(line);
      if (!m) continue;
      expect(COMMAND_HELP[m[1]!], `command ${m[1]}`).toBeDefined();
      for (const f of line.matchAll(/\s(--[a-z][a-z-]*)/g)) used.add(f[1]!);
    }
    used.delete("--yes"); // npx's own flag
    expect([...used]).toEqual(expect.arrayContaining(["--json", "--write", "--ignore", "--list", "--model", "--prompts", "--out"]));
    for (const f of used) expect(help, f).toContain(f);
  });

  it("states the official gpt-6-luna rules", () => {
    expect(skill).toContain(LUNA_MODEL);
    for (const e of LUNA_EFFORTS) expect(skill).toContain(`\`${e}\``);
    expect(skill).toContain('`"minimal"` is not accepted');
    expect(skill).toContain('Start with `"low"`');
    expect(skill).toContain('prompt_cache_options={"ttl": "30m"}');
    expect(skill).toContain("message.output_text.logprobs");
    expect(skill).toContain("breakdate@0 rescue");
    expect(skill).toMatch(/Env and config values change together with the call/);
    expect(skill).toContain(`openai-python ${SDK_MIN.pyEffort}`);
    expect(skill).toContain(`openai-node ${SDK_MIN.nodeNone}`);
    expect(skill).toContain(`openai-python ${SDK_MIN.pyCache}`);
    expect(skill).toContain(`openai-node ${SDK_MIN.nodeCache}`);
  });

  it("has a rule for every group the summary prints, and asks before touching other vendors' models", () => {
    for (const h of [
      "**A. gpt-6-luna.**",
      "**B. Fine-tunes.**",
      "**C. Azure OpenAI.**",
      "**D. Other models with a date ahead.**",
      "**E. Already past.**",
      "**F. Tests and fixtures.**",
      "**G. Notes and price changes.**",
    ]) {
      expect(skill).toContain(h);
    }
    expect(skill).toContain("never pick a replacement or change code from memory");
    expect(skill).toContain("ask before changing anything");
    expect(skill).toContain("Do not lead with the oldest date");
    expect(skill).toContain("git restore");
  });

  it("links the official pages the dataset and core use", () => {
    const gpt4o = getEvent("openai-2027-01-14-gpt-4o")!;
    expect(skill).toContain(gpt4o.sources[0]!.url);
    expect(skill).toContain(LUNA_DOCS_URL);
    // The headline date in the skill matches the dataset.
    expect(gpt4o.date).toBe("2027-01-14");
    expect(skill).toContain("14 Jan 2027");
    for (const id of ["gpt-4o", "gpt-4o-mini", "gpt-4.1", "gpt-4.1-mini"]) {
      expect(events.some((e) => e.date === "2027-01-14" && e.provider === "openai" && e.models?.includes(id))).toBe(true);
    }
  });

  it("is the only SKILL.md in the repo and sits one folder below the root, where `npx skills add` looks", () => {
    // The skills CLI checks each folder directly under the repo root for a SKILL.md, then its standard
    // folders (skills/, .agents/skills/, .claude/skills/ and others). A second SKILL.md would show up as a
    // second skill. Its fallback search goes 5 folders deep and skips node_modules, .git, dist and build.
    const skip = new Set(["node_modules", ".git", "dist", "build", ".next", "out", "coverage", ".research", ".vercel", "tmp"]);
    const found: string[] = [];
    const walk = (dir: string, depth: number) => {
      if (depth > 5) return;
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) {
          if (!skip.has(e.name)) walk(join(dir, e.name), depth + 1);
        } else if (e.name.toLowerCase() === "skill.md") {
          found.push(relative(ROOT, join(dir, e.name)).split("\\").join("/"));
        }
      }
    };
    walk(ROOT, 0);
    expect(found).toEqual(["skill/SKILL.md"]);
  });
});

describe("the summary script in SKILL.md", () => {
  it("prints the next break, the count already past, then each group with up to 5 lines", () => {
    const r = summary(HAND);
    expect(r.code, r.err).toBe(0);
    const lines = r.out.trimEnd().split("\n");
    expect(lines[0]).toBe("Next break: 2026-12-31, 9 days left. 4 breaking findings within 30 days, 5 in all.");
    expect(lines[1]).toBe("Already past: 1 findings name models or services that already shut down.");
    const heads = lines.filter((l) => /^[A-G] /.test(l));
    expect(heads).toEqual(GROUP_LINES);
    expect(r.out).toContain("  app/claude.py:9 claude-x, 2026-12-31, 9 days left, https://example.com/claude");
    expect(r.out).toContain("  app/old.py:2 gpt-4.5-preview, 2025-07-14, 526 days ago,");
    expect(r.out).not.toContain("more");
  });

  it("lists one whole group when given its letter", () => {
    const r = summary(HAND, "D");
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("D other models: 1\n  app/claude.py:9 claude-x");
    expect(r.out).not.toContain("app/chat.py");
    for (const head of GROUP_LINES) expect(r.out).toContain(head);
  });

  it("shows 5 lines per group and says how many more there are", () => {
    const many = JSON.parse(HAND) as { findings: Record<string, unknown>[] };
    for (let i = 10; i < 17; i++) many.findings.push(finding({ file: "app/chat.py", line: i, eventId: "o-luna", replacement: "gpt-6-luna" }));
    const r = summary(JSON.stringify(many));
    expect(r.out).toContain("A gpt-6-luna: 9\n");
    expect(r.out).toContain("  and 4 more\n");
  });

  it("marks a reported next date, and only when every line on that date is reported", () => {
    const hand = JSON.parse(HAND) as { findings: Record<string, unknown>[] };
    for (const f of hand.findings) if (f.match === "claude-x") f.confidence = "tracker";
    const r = summary(JSON.stringify(hand));
    expect(r.code, r.err).toBe(0);
    expect(r.out.split("\n")[0]).toBe("Next break: 2026-12-31, 9 days left (reported, check vendor). 4 breaking findings within 30 days, 5 in all.");
    hand.findings.push(finding({ file: "app/other.py", line: 2, match: "claude-x", eventId: "an", date: "2026-12-31", daysLeft: 9 }));
    expect(summary(JSON.stringify(hand)).out).not.toContain("reported");
  });

  it("says when the scan is partial", () => {
    const partial = { ...(JSON.parse(HAND) as object), summary: { truncated: true } };
    const r = summary(JSON.stringify(partial));
    expect(r.code, r.err).toBe(0);
    expect(r.out.split("\n")[2]).toBe("Partial scan: the file limits stopped the read early, so some files were not checked.");
  });

  it("says when nothing breaks from today on", () => {
    const r = summary(JSON.stringify({ schemaVersion: 1, events: [], findings: [] }));
    expect(r.code).toBe(0);
    expect(r.out).toBe("Nothing breaks from today on.\nAlready past: 0 findings name models or services that already shut down.\n");
  });

  it("stops on a schemaVersion it was not written for", () => {
    const r = summary(JSON.stringify({ schemaVersion: 2, events: [], findings: [] }));
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("This skill reads schemaVersion 1. Update the breakdate skill.");
  });

  it("works when pasted into a shell, quotes and all", () => {
    expect(SUMMARY_JS).not.toContain("'");
    const r = sh(SUMMARY_CMD, HAND);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toBe(summary(HAND).out);
  });

  it("reads the real `check --json` output, with every field the skill names", async () => {
    const anthropic = events.find((e) => e.provider === "anthropic" && e.kind === "model-retirement" && e.date > TODAY && e.models?.length);
    expect(anthropic, "an Anthropic shutdown after today in the dataset").toBeDefined();
    const claude = anthropic!.models![0]!;
    expect(getEvent("openai-2025-07-14-gpt-4.5-preview")?.date).toBe("2025-07-14");
    const dir = tmpDir("breakdate-skill-");
    const put = (p: string, s: string) => {
      mkdirSync(dirname(join(dir, p)), { recursive: true });
      writeFileSync(join(dir, p), s);
    };
    put(
      "app/chat.py",
      'from openai import OpenAI\nclient = OpenAI()\n\ndef ask(q):\n    return client.chat.completions.create(model="gpt-4o", messages=[{"role": "user", "content": q}], temperature=0.2)\n',
    );
    put("app/old.py", 'from openai import OpenAI\nclient = OpenAI()\nclient.chat.completions.create(model="gpt-4.5-preview", messages=[])\n');
    put("app/claude.py", `import anthropic\nanthropic.Anthropic().messages.create(model="${claude}", max_tokens=10, messages=[])\n`);
    put("tests/test_chat.py", 'def test_model():\n    assert MODEL == "gpt-4o-mini"\n');

    const check = await runCli(["check", "--json", "--today", TODAY], { cwd: dir });
    expect(check.code, check.stderr).toBe(0);
    const json = JSON.parse(check.stdout) as {
      schemaVersion: number;
      summary: { next: { date: string; daysLeft: number } | null; pastBreaks: number; truncated: boolean };
      events: Record<string, unknown>[];
      findings: Record<string, unknown>[];
    };
    expect(json.schemaVersion).toBe(1);
    const fields = ["file", "line", "column", "match", "date", "daysLeft", "severity", "context", "fixable", "fineTune", "replacement", "confidence", "message", "docsUrl", "eventId"];
    for (const f of fields) expect(skill, `SKILL.md names ${f}`).toContain(`\`${f}\``);
    expect(json.findings.length).toBeGreaterThan(3);
    for (const f of json.findings) for (const k of fields) expect(f, k).toHaveProperty(k);
    for (const e of json.events) {
      expect(e).toHaveProperty("id");
      expect(e).toHaveProperty("provider");
    }

    const r = summary(check.stdout);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toMatch(/^Next break: 2027-01-14, 23 days left\./);
    // The script agrees with the summary fields the CLI prints.
    expect(r.out).toContain(`Next break: ${json.summary.next!.date}, ${json.summary.next!.daysLeft} days left.`);
    expect(r.out).toContain(`Already past: ${json.summary.pastBreaks} findings`);
    expect(json.summary.truncated).toBe(false);
    expect(r.out).not.toContain("Partial scan");
    expect(r.out).toMatch(/^A gpt-6-luna: \d+\n  app\/chat\.py:5 gpt-4o, 2027-01-14, 23 days left,/m);
    expect(r.out).toMatch(/^E already past: 1\n  app\/old\.py:3 gpt-4\.5-preview, 2025-07-14, \d+ days ago,/m);
    expect(r.out).toMatch(/^F tests and fixtures: 1\n  tests\/test_chat\.py:2 gpt-4o-mini,/m);
    const d = summary(check.stdout, "D");
    expect(d.out).toContain(`  app/claude.py:2 ${claude}, ${anthropic!.date},`);

    // The diff-only line in step 2 prints the same diff `fix --json` carries.
    const fix = await runCli(["fix", "--json", "--today", TODAY], { cwd: dir });
    expect(fix.code, fix.stderr).toBe(0);
    const diff = sh(DIFF_CMD, fix.stdout);
    expect(diff.code, diff.err).toBe(0);
    expect(diff.out).toBe((JSON.parse(fix.stdout) as { diff: string }).diff);
    expect(diff.out).toContain('+    return client.chat.completions.create(model="gpt-6-luna", reasoning_effort="none"');
  });
});

describe("skill copy", () => {
  it("has no em or en dashes, no hype words and no email addresses", () => {
    for (const text of [skill, readme]) {
      expect(text).not.toMatch(/[\u2012-\u2015\u2212]/);
      expect(text).not.toMatch(/\b(revolutionary|seamless|supercharge|game-changer|unlock|effortless|blazing|cutting-edge|leverage)/i);
      expect(text).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/);
    }
  });

  it("README covers the skills CLI, Claude Code, Codex, Cursor and other agents", () => {
    expect(readme).toContain("npx skills add lumooo-labs/breakdate");
    expect(readme).toContain("DISABLE_TELEMETRY=1");
    expect(readme).toContain("~/.claude/skills/breakdate/SKILL.md");
    expect(readme).toContain(".claude/skills/breakdate/SKILL.md");
    expect(readme).toContain("AGENTS.md");
    expect(readme).toContain(".cursor/rules/breakdate.mdc");
    expect(readme).toContain("## Any other agent");
  });
});
