import { spawnSync } from "node:child_process";
import { realpathSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { scan } from "@breakdate/core";
import { afterAll, describe, expect, it } from "vitest";
import { MAX_FILE_CHARS, collectFiles, decodeText, gitFiles, gitTopLevel, inIgnoredDir, walkFiles } from "../src/collect.js";
import { removeTempDirs, tempDir, writeProject } from "./helpers.js";

afterAll(() => removeTempDirs());

describe("inIgnoredDir", () => {
  it("matches vendored and build folders at any depth, env only at the root", () => {
    expect(inIgnoredDir("node_modules/x/index.js")).toBe(true);
    expect(inIgnoredDir("a/b/.venv/lib/x.py")).toBe(true);
    expect(inIgnoredDir("web/.next/server.js")).toBe(true);
    expect(inIgnoredDir("env/bin/python")).toBe(true);
    expect(inIgnoredDir("src/env/config.ts")).toBe(false);
    expect(inIgnoredDir("src/dist.py")).toBe(false);
    expect(inIgnoredDir("src/app.py")).toBe(false);
  });
});

describe("walkFiles", () => {
  it("lists files sorted and prunes ignored folders", () => {
    const root = writeProject(tempDir("walk"), {
      "b.py": "x",
      "a/c.py": "x",
      "node_modules/m/i.js": "x",
      "env/bin/activate": "x",
      "src/env/settings.py": "x",
      ".git/config": "x",
    });
    expect(walkFiles(root)).toEqual(["a/c.py", "b.py", "src/env/settings.py"]);
  });
  it("prunes a nested env folder only when it is a virtualenv, as the CLI does", () => {
    const root = writeProject(tempDir("walkenv"), { "svc/env/pyvenv.cfg": "x", "svc/env/lib/x.py": "x", "app/env/config.py": "x" });
    expect(walkFiles(root)).toEqual(["app/env/config.py"]);
  });
});

describe("collectFiles", () => {
  it("skips lockfiles, docs, binaries and large files, and counts them", () => {
    const root = writeProject(tempDir("collect"), {
      "app.py": 'model = "gpt-4o"\n',
      "package-lock.json": "{}",
      "README.md": "gpt-4o",
      "docs/guide.py": "x",
      "big.py": "x".repeat(2000),
      "bin.dat": Buffer.from([1, 0, 2]),
    });
    const c = collectFiles(root, { includeDocs: false, maxFileBytes: 1000 });
    expect(c.files.map((f) => f.path)).toEqual(["app.py"]);
    expect(c.skipped).toBe(5);
    expect(c.truncated).toBe(false);
    const withDocs = collectFiles(root, { includeDocs: true, maxFileBytes: 1000 });
    expect(withDocs.files.map((f) => f.path)).toEqual(["README.md", "app.py", "docs/guide.py"]);
  });

  it("reads the text files that detect rules name, as the CLI does", () => {
    const root = writeProject(tempDir("manifests"), {
      "requirements.txt": "openai==2.14.0\n",
      "runtime.txt": "python-3.10.4\n",
      "notes.txt": "gpt-4o\n",
    });
    const c = collectFiles(root, { includeDocs: false });
    expect(c.files.map((f) => f.path)).toEqual(["requirements.txt", "runtime.txt"]);
    expect(c.skipped).toBe(1);
    expect(scan(c.files, { today: "2026-12-22" }).findings).toMatchObject([{ file: "runtime.txt", line: 1, date: "2027-01-06" }]);
  });

  it("checks for binary before size: a large binary file counts as binary, not too large", () => {
    const root = writeProject(tempDir("binsize"), {
      "a.py": "x",
      // Over the size limit: a binary extension with no NUL byte, and an unknown type that starts with NUL bytes.
      "assets/demo.mp4": Buffer.alloc(2000, 0x41),
      "data/blob.unknown": Buffer.concat([Buffer.alloc(4, 0), Buffer.alloc(2000, 0x41)]),
      // Under the size limit: a NUL byte after the sniff window still marks the file binary.
      "data/late.dat2": Buffer.concat([Buffer.alloc(900, 0x41), Buffer.alloc(1, 0)]),
      "big.py": "x".repeat(2000),
    });
    const c = collectFiles(root, { includeDocs: false, maxFileBytes: 1000 });
    expect(c.files.map((f) => f.path)).toEqual(["a.py"]);
    expect(c.skipped).toBe(4);
    expect(c.binary).toBe(3);
    expect(c.tooLarge).toBe(1);
  });

  it("counts text over the scanner's character limit as too large", () => {
    const root = writeProject(tempDir("toolarge"), { "big.py": "x".repeat(MAX_FILE_CHARS + 1), "pic.png": Buffer.from("x") });
    const c = collectFiles(root, { includeDocs: false });
    expect(c.tooLarge).toBe(1);
    expect(c.binary).toBe(1);
  });

  it("drops a byte order mark so line 1 columns match the CLI", () => {
    const root = writeProject(tempDir("bom"), {
      "cfg.py": Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('MODEL = "gpt-4o"\nclient.chat.completions.create(model=MODEL)\n')]),
    });
    const c = collectFiles(root, { includeDocs: false });
    expect(c.files[0]!.content.startsWith("MODEL")).toBe(true);
    const r = scan(c.files, { today: "2026-12-22" });
    const f = r.findings.find((x) => x.match === "gpt-4o")!;
    expect([f.line, f.column]).toEqual([1, 10]);
  });

  it("reads files that are not UTF-8 with replacement characters, as the CLI's check does", () => {
    expect(decodeText(Buffer.from([0x61, 0xff, 0x62]))).toBe("a\ufffdb");
    const root = writeProject(tempDir("latin1"), { "a.py": Buffer.concat([Buffer.from("# caf"), Buffer.from([0xe9]), Buffer.from('\nm = "gpt-4o"\n')]) });
    const c = collectFiles(root, { includeDocs: false });
    expect(c.files).toHaveLength(1);
    expect(c.skipped).toBe(0);
  });

  it("skips text over the scanner's character limit before it counts toward the caps", () => {
    const root = writeProject(tempDir("chars"), { "big.py": "x".repeat(MAX_FILE_CHARS + 1), "a.py": "x" });
    const c = collectFiles(root, { includeDocs: false });
    expect(c.files.map((f) => f.path)).toEqual(["a.py"]);
    expect(c.skipped).toBe(1);
  });

  it("skips paths that match the ignore input, with the CLI's patterns", () => {
    const root = writeProject(tempDir("ignore"), {
      "app.py": "x",
      "tests/fixtures/old.py": "x",
      "pkg/fixtures/old.py": "x",
      "examples/a/b.py": "x",
      "src/thing_test.py": "x",
    });
    const c = collectFiles(root, { includeDocs: false, ignore: ["fixtures", "examples/**", "*_test.py"] });
    expect(c.files.map((f) => f.path)).toEqual(["app.py"]);
    expect(c.skipped).toBe(4);
  });

  it("does not count symlinks, as the CLI does not", () => {
    const root = writeProject(tempDir("links"), { "a.py": "x" });
    try {
      symlinkSync(join(root, "a.py"), join(root, "b.py"));
    } catch {
      return;
    }
    // git is not used here (no work tree), so the walk sees the link and skips it without counting.
    const c = collectFiles(root, { includeDocs: false });
    expect(c.files.map((f) => f.path)).toEqual(["a.py"]);
    expect(c.skipped).toBe(0);
  });

  it("stops at the file cap and marks the result partial", () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 10; i++) files[`f${i}.py`] = "x";
    const root = writeProject(tempDir("cap"), files);
    const c = collectFiles(root, { includeDocs: false, maxFiles: 4 });
    expect(c.files).toHaveLength(4);
    expect(c.truncated).toBe(true);
    expect(c.skipped).toBe(6);
    const bytes = collectFiles(root, { includeDocs: false, maxTotalBytes: 3 });
    expect(bytes.files).toHaveLength(3);
    expect(bytes.truncated).toBe(true);
  });

  it("reads code before data, so a cap never leaves the code unread", () => {
    const files: Record<string, string> = { "zz/app.py": "x", "package.json": "{}" };
    for (let i = 0; i < 10; i++) files[`data/deep/${i}.json`] = "{}";
    const root = writeProject(tempDir("cap-data"), files);
    const c = collectFiles(root, { includeDocs: false, maxFiles: 3 });
    expect(c.files.map((f) => f.path)).toEqual(["data/deep/0.json", "package.json", "zz/app.py"]);
    expect(c.truncated).toBe(true);
    expect(c.skipped).toBe(9);
  });

  it("returns null from git outside a work tree, and lists git files inside one", () => {
    const plain = writeProject(tempDir("nogit"), { "a.py": "x" });
    expect(gitFiles(plain)).toBeNull();
    expect(collectFiles(plain, { includeDocs: false }).method).toBe("walk");
    const repo = writeProject(tempDir("git"), { "a.py": "x", "sub/b.py": "x", "skip/c.py": "x", ".gitignore": "skip/\n" });
    if (spawnSync("git", ["init", "-q"], { cwd: repo }).status !== 0) return;
    expect(gitFiles(repo)!.sort()).toEqual([".gitignore", "a.py", "sub/b.py"]);
    // From a subfolder, paths are relative to it.
    expect(gitFiles(`${repo}/sub`)).toEqual(["b.py"]);
    expect(collectFiles(repo, { includeDocs: false }).method).toBe("git");
    // A folder git ignores lists nothing, so the walk takes over.
    const ignored = collectFiles(`${repo}/skip`, { includeDocs: false });
    expect(ignored.method).toBe("walk");
    expect(ignored.files.map((f) => f.path)).toEqual(["c.py"]);
    expect(realpathSync(gitTopLevel(`${repo}/sub`)!)).toBe(realpathSync(repo));
    expect(gitTopLevel(plain)).toBeNull();
  });
});
