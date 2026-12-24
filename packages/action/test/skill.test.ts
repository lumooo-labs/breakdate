// The agent skill lives in skill/ (not a workspace package), so its checks run here.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LUNA_DOCS_URL, LUNA_EFFORTS, LUNA_MODEL, SDK_MIN } from "@breakdate/core";
import { events, getEvent } from "@breakdate/data";
import { describe, expect, it } from "vitest";
import { PKG_DIR } from "./helpers.js";

const SKILL_DIR = join(PKG_DIR, "..", "..", "skill");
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

describe("skill/SKILL.md", () => {
  const fm = frontMatter(skill);

  it("has front matter with a name and a description that says when to use it", () => {
    expect(fm.name).toBe("breakdate");
    const d = fm.description ?? "";
    expect(d.length).toBeGreaterThan(50);
    expect(d.length).toBeLessThanOrEqual(1024);
    for (const term of ["shutdown", "deprecation", "model_not_found", "gpt-4o", "gpt-4.1", "upgrading"]) expect(d).toContain(term);
  });

  // The skill may pin the package major (npx --yes breakdate@0 ...), so commands match with or without "@0".
  const at = (re: RegExp) => skill.search(re);

  it("walks through check, dry run, write, manual steps, re-check and tests", () => {
    const order = [
      /breakdate(@\d+)? check --json/,
      /npx --yes breakdate(@\d+)? fix\n/,
      /breakdate(@\d+)? fix --write/,
      /Handle each manual step/,
      /### 5\. Check again/,
      /Run the project's tests/,
    ].map(at);
    for (const i of order) expect(i).toBeGreaterThan(0);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(skill).toContain("Never commit to or push the default branch");
  });

  it("states the official gpt-6-luna rules", () => {
    expect(skill).toContain(LUNA_MODEL);
    for (const e of LUNA_EFFORTS) expect(skill).toContain(`\`${e}\``);
    expect(skill).toContain('`"minimal"` is not accepted');
    expect(skill).toContain('Start with `"low"`');
    expect(skill).toContain('prompt_cache_options={"ttl": "30m"}');
    expect(skill).toContain("message.output_text.logprobs");
    expect(at(/breakdate(@\d+)? rescue/)).toBeGreaterThan(0);
    expect(skill).toMatch(/Env and config values change together with the call/);
    expect(skill).toContain(`openai-python ${SDK_MIN.pyEffort}`);
    expect(skill).toContain(`openai-node ${SDK_MIN.nodeNone}`);
    expect(skill).toContain(`openai-python ${SDK_MIN.pyCache}`);
    expect(skill).toContain(`openai-node ${SDK_MIN.nodeCache}`);
  });

  it("links the official pages the dataset and core use", () => {
    const gpt4o = getEvent("openai-2027-01-14-gpt-4o")!;
    const deprecations = gpt4o.sources[0]!.url;
    expect(skill).toContain(deprecations);
    expect(skill).toContain(LUNA_DOCS_URL);
    // The headline date in the skill matches the dataset.
    expect(gpt4o.date).toBe("2027-01-14");
    expect(skill).toContain("14 Jan 2027");
    for (const id of ["gpt-4o", "gpt-4o-mini", "gpt-4.1", "gpt-4.1-mini"]) {
      expect(events.some((e) => e.date === "2027-01-14" && e.provider === "openai" && e.models?.includes(id))).toBe(true);
    }
  });
});

describe("skill copy", () => {
  it("has no em or en dashes and no hype words", () => {
    for (const text of [skill, readme]) {
      expect(text).not.toMatch(/[\u2013\u2014]/);
      expect(text).not.toMatch(/\b(revolutionary|seamless|supercharge|game-changer|unlock|effortless|blazing|cutting-edge|leverage)\b/i);
    }
  });

  it("README covers Claude Code, Codex, Cursor and other agents", () => {
    expect(readme).toContain("~/.claude/skills/breakdate/SKILL.md");
    expect(readme).toContain(".claude/skills/breakdate/SKILL.md");
    expect(readme).toContain("AGENTS.md");
    expect(readme).toContain(".cursor/rules/breakdate.mdc");
    expect(readme).toContain("## Any other agent");
  });
});
