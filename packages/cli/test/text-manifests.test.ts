// requirements.txt, constraints.txt and runtime.txt are .txt files, which count as docs. The scanner and the
// fixer still need them: detect rules name them, and the fixer reads the installed openai version there.
import { afterAll, describe, expect, test } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { collectFiles } from "../src/files.js";
import { cleanup, runCli, tmpDir, TODAY } from "./helpers.js";

afterAll(cleanup);

const APP = 'from openai import OpenAI\nclient = OpenAI()\nr = client.chat.completions.create(model="gpt-4o-mini", messages=[])\n';

function setup(files: Record<string, string>): string {
  const dir = tmpDir();
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
  return dir;
}

describe("text files that list dependencies", () => {
  test("are collected without --include-docs, other text files are not", () => {
    const dir = setup({ "requirements.txt": "openai==2.14.0\n", "requirements/dev.txt": "x\n", "requirements-dev.txt": "praw\n", "constraints.txt": "openai==2.14.0\n", "runtime.txt": "python-3.10.4\n", "notes.txt": "gpt-4o\n", "README.md": "gpt-4o\n" });
    const c = collectFiles(dir);
    expect(c.files.map((f) => f.path)).toEqual(["constraints.txt", "requirements-dev.txt", "requirements.txt", "runtime.txt"]);
    expect(c.skippedBy.docs).toBe(3);
  });

  test("check finds the Heroku date in runtime.txt", async () => {
    const dir = setup({ "runtime.txt": "python-3.10.4\n" });
    const r = await runCli(["check", "--today", TODAY, "--json"], { cwd: dir });
    expect(JSON.parse(r.stdout).findings).toMatchObject([{ file: "runtime.txt", line: 1, date: "2027-01-06" }]);
  });

  test("a model name in requirements.txt is not reported", async () => {
    const dir = setup({ "requirements.txt": "# used with gpt-4o\nopenai==2.14.0\n" });
    const r = await runCli(["check", "--today", TODAY, "--json"], { cwd: dir });
    expect(JSON.parse(r.stdout).findings).toEqual([]);
  });

  test("fix reads the pinned openai version: new enough says nothing, too old names the line", async () => {
    const fresh = await runCli(["fix", "--today", TODAY], { cwd: setup({ "reply.py": APP, "requirements.txt": "openai==2.14.0\n" }) });
    expect(fresh.stdout).toContain('model="gpt-6-luna"');
    expect(fresh.stdout).not.toContain("1.58.0");
    const old = await runCli(["fix", "--today", TODAY], { cwd: setup({ "reply.py": APP, "requirements.txt": "openai==1.40.0\n" }) });
    expect(old.stdout).toContain("requirements.txt:1");
    expect(old.stdout).toContain("pins the openai Python package below 1.58.0");
    expect(old.stdout).not.toContain("found no pinned version");
  });
});
