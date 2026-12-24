import { afterAll, describe, expect, test } from "vitest";
import { spawnSync } from "node:child_process";
import { parseGitHubRemote } from "../src/commands/badge.js";
import { cleanup, runCli, tmpDir } from "./helpers.js";

afterAll(cleanup);

const hasGit = spawnSync("git", ["--version"]).status === 0;

describe("parseGitHubRemote", () => {
  test.each([
    ["https://github.com/lumooo-labs/breakdate.git", "lumooo-labs/breakdate"],
    ["https://github.com/lumooo-labs/breakdate", "lumooo-labs/breakdate"],
    ["https://x-access-token:abc@github.com/Owner/Repo.js.git", "Owner/Repo.js"],
    ["git@github.com:owner/repo.git", "owner/repo"],
    ["ssh://git@github.com/owner/repo.git", "owner/repo"],
    ["git://github.com/owner/repo", "owner/repo"],
  ])("%s", (url, expected) => {
    const r = parseGitHubRemote(url);
    expect(r && `${r.owner}/${r.repo}`).toBe(expected);
  });

  test.each(["https://gitlab.com/a/b.git", "https://github.com/onlyowner", "not a url", "https://github.com/a/b/c"])("rejects %s", (url) => {
    expect(parseGitHubRemote(url)).toBeUndefined();
  });
});

describe("badge", () => {
  test.skipIf(!hasGit)("reads owner/repo from the git remote", async () => {
    const dir = tmpDir();
    spawnSync("git", ["init", "-q"], { cwd: dir });
    spawnSync("git", ["remote", "add", "origin", "git@github.com:acme-co/shop-bot.git"], { cwd: dir });
    const r = await runCli(["badge"], { cwd: dir });
    expect(r.code).toBe(0);
    expect(r.stdout).toBe("[![Breakdate](https://breakdate.dev/badge/acme-co/shop-bot.svg)](https://breakdate.dev/check/acme-co/shop-bot)\n");
  });

  test("--repo and --site override", async () => {
    const r = await runCli(["badge", "--repo", "a/b", "--site", "https://example.test/"], { cwd: tmpDir() });
    expect(r.stdout).toBe("[![Breakdate](https://example.test/badge/a/b.svg)](https://example.test/check/a/b)\n");
  });

  test("BREAKDATE_SITE_URL sets the default site", async () => {
    const r = await runCli(["badge", "--repo", "a/b"], { cwd: tmpDir(), env: { BREAKDATE_SITE_URL: "https://staging.example.test" } });
    expect(r.stdout).toContain("https://staging.example.test/badge/a/b.svg");
  });

  test("no remote: plain error, exit 2", async () => {
    const r = await runCli(["badge"], { cwd: tmpDir() });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("breakdate badge --repo owner/name");
  });

  test.each([["--repo", "nope"], ["--repo", "a/b/c"], ["--site", "ftp://x"]])("rejects %s %s", async (flag, value) => {
    const r = await runCli(["badge", flag, value, ...(flag === "--site" ? ["--repo", "a/b"] : [])], { cwd: tmpDir() });
    expect(r.code).toBe(2);
  });
});
