import { afterAll, describe, expect, test } from "vitest";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { collectFiles, displayPrefix, gitListFiles, MAX_FILE_BYTES, MAX_FILE_CHARS } from "../src/files.js";
import { cleanup, runCli, tmpDir, TODAY } from "./helpers.js";

afterAll(cleanup);

const hasGit = spawnSync("git", ["--version"]).status === 0;

function write(dir: string, rel: string, content: string | Buffer) {
  const abs = path.join(dir, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
}

function git(dir: string, ...args: string[]) {
  const r = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
}

const CALL = 'client.chat.completions.create(model="gpt-4o", messages=m)\n';

describe("collectFiles: git repos", () => {
  test.skipIf(!hasGit)("uses git ls-files: tracked and untracked files, minus ignored ones", async () => {
    const dir = tmpDir();
    git(dir, "init", "-q");
    write(dir, ".gitignore", "secret/\n*.log\n");
    write(dir, "tracked.py", CALL);
    write(dir, "untracked.py", CALL);
    write(dir, "secret/hidden.py", CALL);
    write(dir, "debug.log", CALL);
    git(dir, "add", "tracked.py", ".gitignore");
    const c = collectFiles(dir);
    expect(c.source).toBe("git");
    expect(c.files.map((f) => f.path)).toEqual([".gitignore", "tracked.py", "untracked.py"]);
    const r = await runCli(["check", "--today", TODAY, "--json"], { cwd: dir });
    const files = JSON.parse(r.stdout).findings.map((f: { file: string }) => f.file);
    expect(files).toContain("tracked.py");
    expect(files).toContain("untracked.py");
    expect(files).not.toContain("secret/hidden.py");
  });

  test.skipIf(!hasGit)("a subfolder of a repo lists paths relative to that folder", () => {
    const dir = tmpDir();
    git(dir, "init", "-q");
    write(dir, "pkg/app/main.py", CALL);
    write(dir, "other.py", CALL);
    expect(gitListFiles(path.join(dir, "pkg"))).toEqual(["app/main.py"]);
  });

  test.skipIf(!hasGit)("a tracked file deleted from disk is skipped quietly", () => {
    const dir = tmpDir();
    git(dir, "init", "-q");
    write(dir, "gone.py", CALL);
    write(dir, "here.py", CALL);
    git(dir, "add", ".");
    fs.rmSync(path.join(dir, "gone.py"));
    const c = collectFiles(dir);
    expect(c.files.map((f) => f.path)).toEqual(["here.py"]);
    expect(c.skipped).toBe(0);
  });
});

describe("collectFiles: walking a folder that is not a repo", () => {
  test("reads code before data, so a cap never leaves the code unread", () => {
    const dir = tmpDir();
    fs.mkdirSync(path.join(dir, "data"));
    for (let i = 0; i < 10; i++) fs.writeFileSync(path.join(dir, "data", `${i}.json`), "{}");
    fs.mkdirSync(path.join(dir, "zz"));
    fs.writeFileSync(path.join(dir, "zz", "app.py"), "x = 1\n");
    const c = collectFiles(dir, { limits: { maxFiles: 2 } });
    expect(c.files.map((f) => f.path)).toEqual(["data/0.json", "zz/app.py"]);
    expect(c.truncated).toBe(true);
    expect(c.skippedBy["over-limit"]).toBe(9);
  });

  test("walks the tree and skips vendored folders, binary and large files; reads non-UTF-8 files loosely", () => {
    const dir = tmpDir();
    write(dir, "a.py", CALL);
    write(dir, "secret/b.py", CALL);
    write(dir, "node_modules/pkg/index.js", CALL);
    write(dir, ".venv/lib/x.py", CALL);
    write(dir, "env/pyvenv.cfg", "home = /usr\n");
    write(dir, "src/env/settings.py", CALL);
    write(dir, "logo.png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 1]));
    write(dir, "big.py", "x = 1\n".repeat(Math.ceil((MAX_FILE_BYTES + 10) / 6)));
    write(dir, "latin1.py", Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]));
    const c = collectFiles(dir);
    expect(c.source).toBe("walk");
    expect(c.files.map((f) => f.path).sort()).toEqual(["a.py", "latin1.py", "secret/b.py", "src/env/settings.py"]);
    expect(c.files.find((f) => f.path === "latin1.py")!.utf8).toBe(false);
    expect(c.skippedBy).toMatchObject({ binary: 1, "too-large": 1 });
    expect(c.notScanned).toEqual([{ path: "big.py", reason: "too-large" }]);
    // The fixer reads strictly: a file that is not UTF-8 is never read, so it is never written.
    const strict = collectFiles(dir, { strictUtf8: true });
    expect(strict.files.map((f) => f.path)).not.toContain("latin1.py");
    expect(strict.skippedBy).toMatchObject({ "not-utf8": 1 });
  });

  test("a binary file over the size limit counts as binary, not as text too large to scan", () => {
    const dir = tmpDir();
    write(dir, "a.py", CALL);
    const huge = MAX_FILE_BYTES + 10;
    // A binary extension with no NUL byte near the start, and an unknown extension that starts with NUL bytes.
    write(dir, "models/weights.safetensors", Buffer.alloc(huge, 0x41));
    write(dir, "data/blob.bin2", Buffer.concat([Buffer.alloc(16, 0), Buffer.alloc(huge, 0x41)]));
    write(dir, "big.py", "x = 1\n".repeat(Math.ceil(huge / 6)));
    const c = collectFiles(dir);
    expect(c.files.map((f) => f.path)).toEqual(["a.py"]);
    expect(c.skippedBy).toMatchObject({ binary: 2, "too-large": 1 });
    expect(c.notScanned).toEqual([{ path: "big.py", reason: "too-large" }]);
  });

  test("a binary file under the read limit but over the text limit counts as binary, never as text to check by hand", () => {
    const dir = tmpDir();
    write(dir, "a.py", CALL);
    const mid = MAX_FILE_CHARS + 10;
    // Between 1 MB of text and the 4 MiB read limit: a pdf with no NUL byte near the start, a file of unknown
    // type whose first NUL byte comes after the sniff window, and a small image with no NUL byte at all.
    write(dir, "assets/paper.pdf", Buffer.alloc(mid, 0x41));
    write(dir, "data/blob.dat2", Buffer.concat([Buffer.alloc(mid, 0x41), Buffer.alloc(4, 0)]));
    write(dir, "assets/logo.png", Buffer.from("not really a png"));
    write(dir, "big.py", "x = 1\n".repeat(Math.ceil(mid / 6)));
    const c = collectFiles(dir);
    expect(c.files.map((f) => f.path)).toEqual(["a.py"]);
    expect(c.skippedBy).toMatchObject({ binary: 3, "too-large": 1 });
    expect(c.notScanned).toEqual([{ path: "big.py", reason: "too-large" }]);
  });

  test("check never names a binary file under Not scanned", async () => {
    const dir = tmpDir();
    write(dir, "a.py", CALL);
    write(dir, "assets/demo.mp4", Buffer.alloc(MAX_FILE_CHARS + 10, 0x41));
    const r = await runCli(["check", "--today", TODAY], { cwd: dir, env: { BREAKDATE_NO_TIPS: "1" } });
    expect(r.stdout).not.toContain("demo.mp4");
    expect(r.stdout).not.toContain("Not scanned");
    const j = JSON.parse((await runCli(["check", "--today", TODAY, "--json"], { cwd: dir })).stdout);
    expect(j.summary.skippedBy).toMatchObject({ binary: 1, tooLarge: 0 });
    expect(j.summary.notScanned).toEqual([]);
  });

  test("never follows symlinks", () => {
    const dir = tmpDir();
    const outside = tmpDir();
    write(outside, "x.py", CALL);
    write(dir, "a.py", "print(1)\n");
    try {
      fs.symlinkSync(outside, path.join(dir, "linked-dir"));
      fs.symlinkSync(path.join(outside, "x.py"), path.join(dir, "linked.py"));
    } catch {
      return; // symlinks not permitted here
    }
    expect(collectFiles(dir).files.map((f) => f.path)).toEqual(["a.py"]);
  });

  test("lockfiles are read only when asked, for the fixer", () => {
    const dir = tmpDir();
    write(dir, "package-lock.json", '{"packages":{"node_modules/openai":{"version":"6.50.0"}}}\n');
    expect(collectFiles(dir).files).toEqual([]);
    expect(collectFiles(dir, { lockfiles: true }).files.map((f) => f.path)).toEqual(["package-lock.json"]);
  });

  test("--ignore patterns are applied before reading", () => {
    const dir = tmpDir();
    write(dir, "keep.py", CALL);
    write(dir, "examples/demo.py", CALL);
    expect(collectFiles(dir, { ignore: ["examples"] }).files.map((f) => f.path)).toEqual(["keep.py"]);
  });

  test("keeps the byte order mark separately and the line endings as they are", () => {
    const dir = tmpDir();
    write(dir, "bom.py", Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("a = 1\r\nb = 2\r\n")]));
    const [f] = collectFiles(dir).files;
    expect(f!.bom).toBe(true);
    expect(f!.content).toBe("a = 1\r\nb = 2\r\n");
  });
});

test("displayPrefix", () => {
  expect(displayPrefix("/a/b", "/a/b")).toBe("");
  expect(displayPrefix("/a/b", "/a/b/c/d")).toBe("c/d/");
  expect(displayPrefix("/a/b", "/a/x")).toBe("../x/");
  expect(displayPrefix("/home/u/work/deep/inside/here", "/tmp/x")).toBe("/tmp/x/");
});
