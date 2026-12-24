// action.yml and README must match what the code reads and writes.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { computeOutputs } from "../src/report.js";
import { PKG_DIR, removeTempDirs } from "./helpers.js";

afterAll(() => removeTempDirs());

const yml = readFileSync(join(PKG_DIR, "action.yml"), "utf8");
const readme = readFileSync(join(PKG_DIR, "README.md"), "utf8");

/** Keys indented two spaces under a top-level section. */
function keysUnder(section: string): string[] {
  const lines = yml.split("\n");
  const start = lines.indexOf(`${section}:`);
  if (start < 0) return [];
  const keys: string[] = [];
  for (let i = start + 1; i < lines.length; i++) {
    const l = lines[i]!;
    if (/^\S/.test(l)) break;
    const m = /^ {2}([a-z][\w-]*):\s*$/.exec(l);
    if (m) keys.push(m[1]!);
  }
  return keys;
}

describe("action.yml", () => {
  it("runs the bundle on node24 with branding", () => {
    expect(yml).toMatch(/^runs:\n {2}using: "node24"\n {2}main: "dist\/index\.js"$/m);
    expect(yml).toMatch(/^ {2}icon: "calendar"$/m);
    expect(yml).toMatch(/^ {2}color: "orange"$/m);
    expect(yml).toMatch(/^name: "Breakdate"$/m);
    expect(yml).toMatch(/^author: "Lumooo Labs"$/m);
  });

  it("has the Marketplace description, under 125 characters", () => {
    const d = /^description: "([^"]*)"$/m.exec(yml)?.[1] ?? "";
    expect(d).toBe("Find the lines that break when AI models shut down, with the date and source. Annotates PRs and can fail the build.");
    expect(d.length).toBeLessThan(125);
  });

  it("declares the inputs the code reads, with the right defaults", () => {
    expect(keysUnder("inputs")).toEqual(["path", "fail-within", "within", "ignore", "include-docs", "sarif", "summary", "tips"]);
    const def = (name: string) => new RegExp(`^ {2}${name}:\\n(?: {4}.*\\n)*? {4}default: "([^"]*)"`, "m").exec(yml)?.[1];
    expect(def("path")).toBe(".");
    expect(def("fail-within")).toBe("");
    expect(def("within")).toBe("");
    expect(def("include-docs")).toBe("false");
    expect(def("sarif")).toBe("");
    expect(def("summary")).toBe("true");
    expect(def("ignore")).toBe("");
    expect(def("tips")).toBe("true");
  });

  it("every input it declares is read by readInputs, and nothing else", async () => {
    const { readInputs } = await import("../src/inputs.js");
    const asked: string[] = [];
    readInputs((name) => {
      asked.push(name);
      return "";
    });
    expect(asked.sort()).toEqual(keysUnder("inputs").sort());
  });

  it("declares the outputs the code sets", () => {
    const keys = Object.keys(computeOutputs({ findings: [], filesScanned: 0, filesSkipped: 0, byEvent: {} }));
    expect(keysUnder("outputs").sort()).toEqual(keys.sort());
  });
});

describe("copy", () => {
  it("has no em or en dashes and no hype words", () => {
    for (const text of [yml, readme]) {
      expect(text).not.toMatch(/[\u2013\u2014]/);
      expect(text).not.toMatch(/\b(revolutionary|seamless|supercharge|game-changer|unlock|effortless|blazing|cutting-edge|leverage)\b/i);
    }
  });

  it("README shows every input and the four workflows", () => {
    for (const k of keysUnder("inputs")) expect(readme).toContain(`\`${k}\``);
    for (const k of keysUnder("outputs")) expect(readme).toContain(`\`${k}\``);
    expect(readme).toContain("uses: lumooo-labs/breakdate-action@v0");
    expect(readme).not.toContain("breakdate-action@v1");
    expect(readme).toContain("ignore: |");
    expect(readme).toContain("fail-within: 30d");
    expect(readme).toContain("github/codeql-action/upload-sarif");
    expect(readme).toContain("schedule:");
    expect(readme).toContain("security-events: write");
  });
});

describe("release staging", () => {
  it("copies action.yml, README and the bundle, and the staged action runs", { timeout: 60_000 }, async () => {
    const { spawnSync } = await import("node:child_process");
    const { existsSync } = await import("node:fs");
    const { ensureBundle, tempDir } = await import("./helpers.js");
    ensureBundle();
    const out = tempDir("release");
    const res = spawnSync(process.execPath, [join(PKG_DIR, "scripts", "stage-release.mjs"), out], { encoding: "utf8" });
    expect(res.status).toBe(0);
    for (const f of ["action.yml", "README.md", "LICENSE", "dist/index.js", "dist/licenses.txt"]) expect(existsSync(join(out, f))).toBe(true);
    const { readdirSync, readFileSync: read } = await import("node:fs");
    // Only the action's own files go to the release repo.
    expect(readdirSync(out).sort()).toEqual(["LICENSE", "README.md", "action.yml", "dist"]);
    expect(read(join(out, "LICENSE"), "utf8")).toContain("Copyright (c) 2026 Lumooo Labs");
    // The staged bundle needs nothing from the monorepo.
    const run = spawnSync(process.execPath, [join(out, "dist", "index.js")], {
      cwd: out,
      encoding: "utf8",
      env: { PATH: process.env.PATH ?? "", GITHUB_WORKSPACE: out, BREAKDATE_TODAY: "2026-12-22", "INPUT_INCLUDE-DOCS": "false", INPUT_SUMMARY: "false" },
    });
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("Breakdate 0.1.0");
  });
});
