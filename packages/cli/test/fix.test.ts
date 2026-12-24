import { afterAll, describe, expect, test } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { planFixRun, writeFixRun } from "../src/commands/fix.js";
import { matchLineEndings } from "../src/write.js";
import { cleanup, copyFixture, makeCtx, runCli, tmpDir, TODAY } from "./helpers.js";

afterAll(cleanup);

const PY = [
  "from openai import OpenAI",
  "client = OpenAI()",
  "r = client.chat.completions.create(",
  '    model="gpt-4o",',
  "    messages=m,",
  "    temperature=0.2,",
  ")",
  "",
].join("\n");

function setup(files: Record<string, string | Buffer>): string {
  const dir = tmpDir();
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
  return dir;
}

describe("fix: dry run", () => {
  test("prints a unified diff and manual steps, writes nothing", async () => {
    const dir = copyFixture("basic");
    const before = fs.readFileSync(path.join(dir, "app/chat.py"), "utf8");
    const r = await runCli(["fix", "--today", TODAY], { cwd: dir });
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("--- a/app/chat.py\n+++ b/app/chat.py");
    expect(r.stdout).toContain('-        model="gpt-4o",');
    expect(r.stdout).toContain('+        model="gpt-6-luna",');
    expect(r.stdout).toContain('+        reasoning_effort="none",');
    expect(r.stdout).toContain("Manual steps (");
    expect(r.stdout).toMatch(/app\/legacy_ft\.py:1 .*npx breakdate rescue --model ft:gpt-4o-mini-2024-07-18:acme::abc123/);
    expect(r.stdout).toContain("Docs: https://");
    expect(r.stdout.split("\n")[0]).toMatch(/Dry run: no files changed\. Add --write to apply\.$/);
    expect(fs.readFileSync(path.join(dir, "app/chat.py"), "utf8")).toBe(before);
    expect(r.stdout).not.toContain("Look after client apps");
  });

  test("--json has a stable shape", async () => {
    const dir = copyFixture("basic");
    const r = await runCli(["fix", "--today", TODAY, "--json"], { cwd: dir });
    const j = JSON.parse(r.stdout);
    expect(Object.keys(j)).toEqual(["schemaVersion", "tool", "today", "root", "mode", "options", "summary", "files", "edits", "manual", "refused", "notRead", "error", "diff"]);
    expect(j.schemaVersion).toBe(1);
    expect(j.mode).toBe("dry-run");
    expect(j.summary.edits).toBeGreaterThan(0);
    expect(j.summary.written).toBe(0);
    expect(j.edits[0]).toEqual(expect.objectContaining({ file: expect.any(String), line: expect.any(Number), ruleId: expect.any(String) }));
    expect(j.diff).toContain("+++ b/app/chat.py");
  });

  test("--swap-model-only also changes env and config values, with a set-effort step", async () => {
    const dir = copyFixture("basic");
    const plain = JSON.parse((await runCli(["fix", "--today", TODAY, "--json"], { cwd: dir })).stdout);
    const swap = JSON.parse((await runCli(["fix", "--today", TODAY, "--json", "--swap-model-only"], { cwd: dir })).stdout);
    expect(plain.files.map((f: { file: string }) => f.file)).not.toContain(".env.example");
    expect(swap.files.map((f: { file: string }) => f.file)).toContain(".env.example");
    expect(swap.options.swapModelOnly).toBe(true);
  });

  test("--replacement is passed to the planner", async () => {
    const dir = setup({ "app.py": PY });
    const j = JSON.parse((await runCli(["fix", "--today", TODAY, "--json", "--replacement", "gpt-6-sol"], { cwd: dir })).stdout);
    expect(j.options.replacement).toBe("gpt-6-sol");
    expect(j.diff).toContain('model="gpt-6-sol"');
  });

  test("--replacement rejects junk", async () => {
    const dir = setup({ "app.py": PY });
    const r = await runCli(["fix", "--replacement", "gpt 6"], { cwd: dir });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("--replacement needs a model ID");
  });
});

describe("fix --write", () => {
  test("applies edits, writes only changed files, and is idempotent", async () => {
    const dir = setup({ "app.py": PY, "notes.py": "print('nothing to see')\n" });
    const untouched = path.join(dir, "notes.py");
    const old = new Date("2020-01-01T00:00:00Z");
    fs.utimesSync(untouched, old, old);
    const r = await runCli(["fix", "--today", TODAY, "--write"], { cwd: dir });
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/Wrote 1 file \(2 edits in 1 file\)\./);
    const after = fs.readFileSync(path.join(dir, "app.py"), "utf8");
    expect(after).toContain('model="gpt-6-luna",\n    reasoning_effort="none",');
    expect(fs.statSync(untouched).mtime.getTime()).toBe(old.getTime());
    // no temp files left behind
    expect(fs.readdirSync(dir).filter((n) => n.includes(".breakdate-"))).toEqual([]);
    const again = await runCli(["fix", "--today", TODAY, "--write"], { cwd: dir });
    expect(again.code).toBe(0);
    expect(fs.readFileSync(path.join(dir, "app.py"), "utf8")).toBe(after);
    expect(again.stdout).not.toContain("Wrote");
  });

  test("a second --write with no edits says plainly what is left, never 'after these edits'", async () => {
    const dir = copyFixture("basic");
    const first = await runCli(["fix", "--today", TODAY, "--write"], { cwd: dir });
    expect(first.stdout).toMatch(/Wrote 2 files/);
    const again = await runCli(["fix", "--today", TODAY, "--write"], { cwd: dir });
    expect(again.code).toBe(0);
    expect(again.stdout).not.toContain("after these edits");
    expect(again.stdout).not.toContain("Wrote");
    expect(again.stdout.split("\n")[0]).toMatch(/^Nothing to change automatically\. \d+ lines still break\. \d+ manual steps\.$/);
  });

  test("the summary line comes first, manual steps are grouped with at most 5 places each", async () => {
    const files: Record<string, string> = { "app.py": PY };
    for (let i = 0; i < 8; i++) files[`cfg/s${i}.yaml`] = "assistant:\n  model: gpt-4.1\n";
    const dir = setup(files);
    const r = await runCli(["fix", "--today", TODAY], { cwd: dir });
    const lines = r.stdout.split("\n");
    expect(lines[0]).toMatch(/^2 edits in 1 file\. \d+ manual steps\. 8 breaking lines left after these edits\. Dry run: no files changed\. Add --write to apply\.$/);
    expect(r.stdout).toContain("cfg/s0.yaml:2, cfg/s1.yaml:2, cfg/s2.yaml:2, cfg/s3.yaml:2, cfg/s4.yaml:2, and 3 more");
    expect(r.stdout).toContain("Run with --all to see every manual step.");
    const all = await runCli(["fix", "--today", TODAY, "--all"], { cwd: dir });
    expect(all.stdout.match(/^  cfg\/s\d\.yaml:2  /gm)).toHaveLength(8);
    expect(all.stdout).not.toContain("--all");
  });

  test("keeps CRLF line endings", async () => {
    const dir = setup({ "app.py": PY.replace(/\n/g, "\r\n") });
    await runCli(["fix", "--today", TODAY, "--write"], { cwd: dir });
    const after = fs.readFileSync(path.join(dir, "app.py"), "utf8");
    expect(after).toContain('model="gpt-6-luna",\r\n    reasoning_effort="none",\r\n');
    expect(after.replace(/\r\n/g, "")).not.toContain("\n");
  });

  test("keeps the byte order mark", async () => {
    const bom = Buffer.from([0xef, 0xbb, 0xbf]);
    const dir = setup({ "app.py": Buffer.concat([bom, Buffer.from(PY)]) });
    await runCli(["fix", "--today", TODAY, "--write"], { cwd: dir });
    const buf = fs.readFileSync(path.join(dir, "app.py"));
    expect([...buf.subarray(0, 3)]).toEqual([...bom]);
    expect(buf.subarray(3, 6).toString()).toBe("fro");
    expect(buf.toString("utf8")).toContain('model="gpt-6-luna"');
  });

  test.skipIf(process.platform === "win32")("keeps the file mode", async () => {
    const dir = setup({ "run.py": "#!/usr/bin/env python3\n" + PY });
    fs.chmodSync(path.join(dir, "run.py"), 0o750);
    await runCli(["fix", "--today", TODAY, "--write"], { cwd: dir });
    expect(fs.readFileSync(path.join(dir, "run.py"), "utf8")).toContain("gpt-6-luna");
    expect(fs.statSync(path.join(dir, "run.py")).mode & 0o777).toBe(0o750);
  });

  test("refuses to write anything if a file changed on disk since it was read", () => {
    const dir = setup({ "a.py": PY, "b.py": PY });
    const { ctx } = makeCtx([], { cwd: dir });
    const run = planFixRun(ctx, { target: dir, today: TODAY, ignore: [], includeDocs: false, swapModelOnly: false });
    expect(run.changed.map((c) => c.file.path)).toEqual(["a.py", "b.py"]);
    fs.appendFileSync(path.join(dir, "b.py"), "# edited by someone else\n");
    const out = writeFixRun(run);
    expect(out.written).toEqual([]);
    expect(out.refused).toEqual([{ file: "b.py", reason: "it changed after Breakdate read it" }]);
    expect(fs.readFileSync(path.join(dir, "a.py"), "utf8")).toBe(PY);
  });

  test("refuses when a file was replaced by a symlink", () => {
    const dir = setup({ "a.py": PY });
    const { ctx } = makeCtx([], { cwd: dir });
    const run = planFixRun(ctx, { target: dir, today: TODAY, ignore: [], includeDocs: false, swapModelOnly: false });
    const other = path.join(dir, "elsewhere.py");
    fs.writeFileSync(other, PY);
    fs.rmSync(path.join(dir, "a.py"));
    try {
      fs.symlinkSync(other, path.join(dir, "a.py"));
    } catch {
      return;
    }
    const out = writeFixRun(run);
    expect(out.refused[0]?.reason).toBe("it is no longer a regular file");
    expect(fs.readFileSync(other, "utf8")).toBe(PY);
  });

  test("--write --json reports what was written", async () => {
    const dir = setup({ "app.py": PY });
    const r = await runCli(["fix", "--today", TODAY, "--write", "--json"], { cwd: dir });
    const j = JSON.parse(r.stdout);
    expect(j.mode).toBe("write");
    expect(j.files).toEqual([{ file: "app.py", edits: 2, written: true }]);
    expect(j.summary.written).toBe(1);
  });
});

test("matchLineEndings only converts when the file was all CRLF", () => {
  expect(matchLineEndings("a\r\nb\r\n", "a\r\nx\nb\r\n")).toBe("a\r\nx\r\nb\r\n");
  expect(matchLineEndings("a\nb\r\n", "a\nx\nb\r\n")).toBe("a\nx\nb\r\n");
  expect(matchLineEndings("a\nb\n", "a\nx\n")).toBe("a\nx\n");
  expect(matchLineEndings("one line", "one line\nmore")).toBe("one line\nmore");
});
