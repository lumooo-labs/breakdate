// End-to-end: run the built bundle (dist/cli.js) as a real process against fixture projects.
// The bundle is built first if it is missing or older than the sources.
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import pkg from "../package.json" with { type: "json" };
import { cleanup, copyFixture, tmpDir, TODAY } from "./helpers.js";

const PKG_DIR = fileURLToPath(new URL("..", import.meta.url));
const CLI = path.join(PKG_DIR, "dist", "cli.js");
const hasGit = spawnSync("git", ["--version"]).status === 0;

function newestMtime(dir: string): number {
  let t = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    t = Math.max(t, e.isDirectory() ? newestMtime(p) : fs.statSync(p).mtimeMs);
  }
  return t;
}

beforeAll(() => {
  const srcDirs = [path.join(PKG_DIR, "src"), path.join(PKG_DIR, "../core/src"), path.join(PKG_DIR, "../data/src")];
  const stale = !fs.existsSync(CLI) || srcDirs.some((d) => fs.existsSync(d) && newestMtime(d) > fs.statSync(CLI).mtimeMs);
  if (stale) {
    const require = createRequire(import.meta.url);
    const tsupPkg = require.resolve("tsup/package.json");
    const bin = JSON.parse(fs.readFileSync(tsupPkg, "utf8")).bin;
    const rel = typeof bin === "string" ? bin : bin.tsup;
    const r = spawnSync(process.execPath, [path.join(path.dirname(tsupPkg), rel)], { cwd: PKG_DIR, encoding: "utf8" });
    if (r.status !== 0) throw new Error(`Build failed:\n${r.stdout}\n${r.stderr}`);
  }
}, 120_000);

afterAll(cleanup);

function cli(args: string[], cwd: string, env: Record<string, string> = {}) {
  const r = spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    encoding: "utf8",
    env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", NO_COLOR: "1", ...env },
  });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

describe("built bundle", () => {
  test("has a shebang, is executable and is one self-contained file", () => {
    const text = fs.readFileSync(CLI, "utf8");
    expect(text.startsWith("#!/usr/bin/env node\n")).toBe(true);
    expect(text).not.toMatch(/from ["']@breakdate\//);
    if (process.platform !== "win32") expect(fs.statSync(CLI).mode & 0o111).not.toBe(0);
  });

  test("--version", () => {
    const r = cli(["--version"], tmpDir());
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(new RegExp(`^breakdate ${pkg.version.replace(/\./g, "\\.")} \\(data as of`));
  });

  test("check on a fixture project: report, total, tip, exit 0", () => {
    const dir = copyFixture("basic");
    // Things that must never be scanned.
    fs.mkdirSync(path.join(dir, "node_modules", "dep"), { recursive: true });
    fs.writeFileSync(path.join(dir, "node_modules", "dep", "index.js"), 'openai.chat.completions.create({ model: "gpt-4o" })\n');
    fs.writeFileSync(path.join(dir, "blob.bin.py"), Buffer.from([0x67, 0x70, 0x74, 0, 0x2d, 0x34, 0x6f]));
    const r = cli(["check", "--today", TODAY], dir);
    expect(r.code).toBe(0);
    expect(r.stderr).toBe("");
    expect(r.stdout).toContain("6 Jan 2027, 15 days left");
    expect(r.stdout).toContain("app/chat.py:8:16");
    expect(r.stdout).not.toContain("node_modules");
    expect(r.stdout).not.toContain("blob.bin.py");
    expect(r.stdout).toMatch(/\d+ findings in \d+ files/);
    expect(r.stdout.trimEnd().endsWith("Look after client apps? One dashboard and a monthly client report: https://breakdate.dev/for-freelancers")).toBe(true);
    expect(r.stdout).not.toMatch(/\u001b\[/);
  });

  test("--fail-within exit codes", () => {
    const dir = copyFixture("basic");
    expect(cli(["check", "--today", TODAY, "--fail-within", "30d", "--quiet"], dir).code).toBe(1);
    expect(cli(["check", "--today", TODAY, "--fail-within", "7d", "--quiet"], dir).code).toBe(0);
    expect(cli(["check", "--today", TODAY, "--fail-within", "nope"], dir).code).toBe(2);
  });

  test("--json, --sarif and --markdown", () => {
    const dir = copyFixture("basic");
    const j = JSON.parse(cli(["check", "--today", TODAY, "--json"], dir).stdout);
    expect(j.schemaVersion).toBe(1);
    expect(j.summary.findings).toBeGreaterThan(0);
    const s = JSON.parse(cli(["check", "--today", TODAY, "--sarif"], dir).stdout);
    expect(s.version).toBe("2.1.0");
    expect(s.runs[0].results.length).toBe(j.summary.findings);
    const md = cli(["check", "--today", TODAY, "--markdown"], dir).stdout;
    expect(md.startsWith("### Breakdate report")).toBe(true);
    expect(md).not.toContain("Look after client apps");
  });

  test("fix: dry run, then --write, then idempotent", () => {
    const dir = copyFixture("basic");
    const before = cli(["check", "--today", TODAY, "--json"], dir);
    const dry = cli(["fix", "--today", TODAY], dir);
    expect(dry.code).toBe(0);
    expect(dry.stdout).toContain("+++ b/app/chat.py");
    expect(fs.readFileSync(path.join(dir, "app/chat.py"), "utf8")).toContain('model="gpt-4o"');
    const w = cli(["fix", "--today", TODAY, "--write"], dir);
    expect(w.code).toBe(0);
    expect(w.stdout).toMatch(/Wrote 2 files/);
    expect(fs.readFileSync(path.join(dir, "app/chat.py"), "utf8")).toContain('model="gpt-6-luna",\n        reasoning_effort="none",');
    const after = JSON.parse(cli(["check", "--today", TODAY, "--json"], dir).stdout);
    expect(after.summary.fixable).toBe(0);
    expect(after.summary.findings).toBeLessThan(JSON.parse(before.stdout).summary.findings);
    const again = cli(["fix", "--today", TODAY, "--write"], dir);
    expect(again.code).toBe(0);
    expect(again.stdout).not.toContain("Wrote");
  });

  test.skipIf(!hasGit)("check inside a git repo skips ignored files", () => {
    const dir = copyFixture("basic");
    spawnSync("git", ["init", "-q"], { cwd: dir });
    fs.writeFileSync(path.join(dir, ".gitignore"), "app/\n");
    const j = JSON.parse(cli(["check", "--today", TODAY, "--json"], dir).stdout);
    expect(j.findings.some((f: { file: string }) => f.file.startsWith("app/"))).toBe(false);
    expect(j.findings.some((f: { file: string }) => f.file === "src/agent.ts")).toBe(true);
  });

  test("calendar and badge work offline", () => {
    const c = JSON.parse(cli(["calendar", "--today", TODAY, "--json", "--provider", "openai"], tmpDir()).stdout);
    expect(c.events.some((e: { id: string }) => e.id === "openai-2027-01-14-gpt-4o")).toBe(true);
    const b = cli(["badge", "--repo", "acme/app"], tmpDir());
    expect(b.stdout).toBe("[![Breakdate](https://breakdate.dev/badge/acme/app.svg)](https://breakdate.dev/check/acme/app)\n");
  });

  test("rescue without a key fails before any network use", () => {
    const r = cli(["rescue", "--list"], tmpDir());
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("OPENAI_API_KEY");
  });

  test("usage errors exit 2 with a plain message on stderr", () => {
    const r = cli(["check", "--nope"], tmpDir());
    expect(r.code).toBe(2);
    expect(r.stdout).toBe("");
    expect(r.stderr).toMatch(/^breakdate: Unknown option --nope for breakdate check\./);
  });

  test.skipIf(process.platform === "win32")("a closed pipe does not print an error", () => {
    const sh = spawnSync("sh", ["-c", `"${process.execPath}" "${CLI}" calendar --within 36500 --today ${TODAY} | head -n 1`], { encoding: "utf8", env: { PATH: process.env.PATH ?? "", NO_COLOR: "1" } });
    expect(sh.status).toBe(0);
    expect(sh.stdout.split("\n").filter(Boolean)).toHaveLength(1);
    expect(sh.stderr).toBe("");
  });
});
