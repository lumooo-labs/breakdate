import { afterAll, describe, expect, test } from "vitest";
import { DATA_AS_OF } from "@breakdate/data";
import { CHECK_HELP, COMMAND_HELP, MAIN_HELP } from "../src/help.js";
import { VERSION } from "../src/version.js";
import pkg from "../package.json" with { type: "json" };
import { cleanup, runCli, tmpDir } from "./helpers.js";

afterAll(cleanup);

describe("version and help", () => {
  test("--version prints the package version and the data date", async () => {
    for (const flag of ["--version", "-v", "-V"]) {
      const r = await runCli([flag], { cwd: tmpDir() });
      expect(r.code).toBe(0);
      expect(r.stdout).toMatch(new RegExp(`^breakdate ${pkg.version.replace(/\./g, "\\.")} \\(data as of \\d+ \\w+ \\d{4}\\)\\n$`));
    }
    expect(VERSION).toBe(pkg.version);
    expect(DATA_AS_OF).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  test("no arguments and --help print the main help", async () => {
    expect((await runCli([], { cwd: tmpDir() })).stdout).toBe(MAIN_HELP);
    expect((await runCli(["--help"], { cwd: tmpDir() })).stdout).toBe(MAIN_HELP);
    expect((await runCli(["help"], { cwd: tmpDir() })).stdout).toBe(MAIN_HELP);
  });

  test("help per command, three ways", async () => {
    for (const cmd of Object.keys(COMMAND_HELP)) {
      expect((await runCli(["help", cmd], { cwd: tmpDir() })).stdout).toBe(COMMAND_HELP[cmd]);
      expect((await runCli([cmd, "--help"], { cwd: tmpDir() })).stdout).toBe(COMMAND_HELP[cmd]);
      expect((await runCli([cmd, "-h"], { cwd: tmpDir() })).stdout).toBe(COMMAND_HELP[cmd]);
    }
    expect(CHECK_HELP).toContain("--fail-within");
  });

  test("help text follows the copy rules", () => {
    const all = [MAIN_HELP, ...Object.values(COMMAND_HELP)].join("\n");
    expect(all).not.toMatch(/[\u2013\u2014]/);
    expect(all).not.toMatch(/\b(revolutionary|seamless|supercharge|game-changer|unlock|effortless|blazing|cutting-edge|leverage)\b/i);
  });

  test("help for an unknown command is a usage error", async () => {
    const r = await runCli(["help", "nope"], { cwd: tmpDir() });
    expect(r.code).toBe(2);
  });

  test("unknown command that is a path suggests check", async () => {
    const dir = tmpDir();
    const r = await runCli([".."], { cwd: dir });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("To scan it, run breakdate check ... Run breakdate --help");
  });
});
