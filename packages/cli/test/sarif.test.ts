import { afterAll, describe, expect, test } from "vitest";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { pathToUri } from "../src/report/sarif.js";
import { cleanup, copyFixture, runCli, tmpDir, TODAY } from "./helpers.js";

afterAll(cleanup);

type Json = Record<string, any>;

/**
 * Structural checks from the SARIF 2.1.0 spec (OASIS) for the parts we emit:
 * required properties, enums, 1-based regions, rule index consistency and URI references.
 */
function validateSarif(doc: Json): string[] {
  const errs: string[] = [];
  const req = (cond: unknown, msg: string) => {
    if (!cond) errs.push(msg);
  };
  req(doc.version === "2.1.0", "version must be 2.1.0");
  req(typeof doc.$schema === "string" && doc.$schema.includes("sarif-2.1.0"), "$schema should point at the 2.1.0 schema");
  req(Array.isArray(doc.runs) && doc.runs.length === 1, "runs must be an array with one run");
  for (const run of doc.runs ?? []) {
    const driver = run.tool?.driver;
    req(typeof driver?.name === "string" && driver.name.length > 0, "tool.driver.name is required");
    req(/^\d+\.\d+\.\d+/.test(driver?.semanticVersion ?? ""), "driver.semanticVersion should be semver");
    req(Array.isArray(driver?.rules), "driver.rules must be an array");
    req(["utf16CodeUnits", "unicodeCodePoints"].includes(run.columnKind), "columnKind enum");
    const ids = new Set<string>();
    for (const rule of driver?.rules ?? []) {
      req(typeof rule.id === "string" && rule.id.length > 0, "rule.id is required");
      req(!ids.has(rule.id), `duplicate rule id ${rule.id}`);
      ids.add(rule.id);
      req(typeof rule.shortDescription?.text === "string", `rule ${rule.id} needs shortDescription.text`);
      req(typeof rule.fullDescription?.text === "string", `rule ${rule.id} needs fullDescription.text`);
      req(typeof rule.help?.text === "string", `rule ${rule.id} needs help.text`);
      try {
        const u = new URL(rule.helpUri);
        req(u.protocol === "https:", `rule ${rule.id} helpUri must be https`);
      } catch {
        errs.push(`rule ${rule.id} helpUri must be an absolute URL`);
      }
      req(["none", "note", "warning", "error"].includes(rule.defaultConfiguration?.level), `rule ${rule.id} level enum`);
    }
    req(Array.isArray(run.results), "results must be an array");
    for (const res of run.results ?? []) {
      req(typeof res.message?.text === "string" && res.message.text.length > 0, "result.message.text is required");
      req(["none", "note", "warning", "error"].includes(res.level), "result.level enum");
      req(Number.isInteger(res.ruleIndex) && driver.rules[res.ruleIndex]?.id === res.ruleId, `ruleIndex must point at ruleId ${res.ruleId}`);
      req(Array.isArray(res.locations) && res.locations.length === 1, "one location per result");
      const pl = res.locations?.[0]?.physicalLocation;
      const uri: string = pl?.artifactLocation?.uri ?? "";
      req(uri.length > 0 && !uri.includes("\\") && !/^[a-z]+:/i.test(uri) && !uri.includes(" "), `uri must be a relative URI reference: ${uri}`);
      const reg = pl?.region ?? {};
      req(Number.isInteger(reg.startLine) && reg.startLine >= 1, "startLine >= 1");
      req(Number.isInteger(reg.startColumn) && reg.startColumn >= 1, "startColumn >= 1");
      req(reg.endLine === undefined || reg.endLine >= reg.startLine, "endLine >= startLine");
      req(reg.endColumn === undefined || reg.endColumn > reg.startColumn, "endColumn > startColumn");
      const fp = res.partialFingerprints ?? {};
      req(Object.values(fp).every((v) => typeof v === "string"), "fingerprints are strings");
    }
  }
  return errs;
}

describe("check --sarif", () => {
  test("valid SARIF 2.1.0 with rules, locations and help links", async () => {
    const dir = copyFixture("basic");
    const r = await runCli(["check", "--today", TODAY, "--sarif", "--fail-within", "20d"], { cwd: dir });
    expect(r.code).toBe(1);
    const doc = JSON.parse(r.stdout);
    expect(validateSarif(doc)).toEqual([]);
    const run = doc.runs[0];
    expect(run.tool.driver.name).toBe("Breakdate");
    expect(run.results.length).toBeGreaterThan(3);
    const byFile = (uri: string, rule: string) =>
      run.results.find((x: Json) => x.locations[0].physicalLocation.artifactLocation.uri === uri && x.ruleId.startsWith(rule));
    // tts-1 breaks in 15 days: inside --fail-within 20d -> error.
    expect(byFile("app/speech.py", "model-id/").level).toBe("error");
    // gpt-4o breaks in 23 days: outside the window -> warning.
    const chat = byFile("app/chat.py", "model-id/");
    expect(chat.level).toBe("warning");
    expect(chat.locations[0].physicalLocation.region).toEqual({ startLine: 8, startColumn: 16, endLine: 8, endColumn: 22 });
    // Parameter risks change behaviour: warning.
    expect(byFile("app/chat.py", "param-temperature/").level).toBe("warning");
    const rule = run.tool.driver.rules[chat.ruleIndex];
    expect(rule.id).toBe("model-id/openai-2027-01-14-gpt-4o");
    expect(rule.shortDescription.text).toBe("OpenAI shuts down gpt-4o (14 Jan 2027)");
    expect(rule.helpUri).toBe("https://developers.openai.com/api/docs/deprecations");
    expect(r.stdout).not.toContain("Look after client apps");
  });

  test("without --fail-within, future breaks are warnings and past breaks are errors", async () => {
    const dir = copyFixture("basic");
    const future = JSON.parse((await runCli(["check", "--today", TODAY, "--sarif"], { cwd: dir })).stdout);
    expect(future.runs[0].results.every((x: Json) => x.level !== "error")).toBe(true);
    const past = JSON.parse((await runCli(["check", "--today", "2027-02-01", "--sarif"], { cwd: dir })).stdout);
    expect(past.runs[0].results.filter((x: Json) => x.properties.severity === "breaks").every((x: Json) => x.level === "error")).toBe(true);
    expect(validateSarif(past)).toEqual([]);
  });

  test("an empty run is still valid", async () => {
    const dir = copyFixture("clean");
    const doc = JSON.parse((await runCli(["check", "--today", TODAY, "--sarif"], { cwd: dir })).stdout);
    expect(validateSarif(doc)).toEqual([]);
    expect(doc.runs[0].results).toEqual([]);
  });

  test("paths with spaces and unicode are percent-encoded", async () => {
    const dir = copyFixture("clean");
    fs.mkdirSync(path.join(dir, "my app"));
    fs.writeFileSync(path.join(dir, "my app", "ça.py"), 'client.chat.completions.create(model="gpt-4o", messages=m)\n');
    const doc = JSON.parse((await runCli(["check", "--today", TODAY, "--sarif"], { cwd: dir })).stdout);
    expect(validateSarif(doc)).toEqual([]);
    expect(doc.runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri).toBe("my%20app/%C3%A7a.py");
  });

  test("fingerprints differ for two hits of the same model in one file", async () => {
    const dir = copyFixture("clean");
    fs.writeFileSync(
      path.join(dir, "two.py"),
      'a = client.chat.completions.create(model="gpt-4o", messages=m)\nb = client.chat.completions.create(model="gpt-4o", messages=m)\n',
    );
    const doc = JSON.parse((await runCli(["check", "--today", TODAY, "--sarif"], { cwd: dir })).stdout);
    const fps = doc.runs[0].results.filter((x: Json) => x.ruleId.startsWith("model-id/")).map((x: Json) => x.partialFingerprints["breakdate/v1"]);
    expect(fps).toHaveLength(2);
    expect(new Set(fps).size).toBe(2);
  });
});

test("pathToUri keeps relative segments", () => {
  expect(pathToUri("../a b/c#d.py")).toBe("../a%20b/c%23d.py");
});

describe("SARIF URIs are relative to the repo root", () => {
  const hasGit = spawnSync("git", ["--version"]).status === 0;
  const CALL = 'client.chat.completions.create(model="gpt-4o", messages=m)\n';

  function repo(): string {
    const dir = copyFixture("clean");
    fs.mkdirSync(path.join(dir, "lib"));
    fs.writeFileSync(path.join(dir, "lib", "ask.ts"), CALL);
    return dir;
  }

  function uris(doc: Json): string[] {
    return doc.runs[0].results.map((x: Json) => x.locations[0].physicalLocation.artifactLocation.uri);
  }

  test.skipIf(!hasGit)("from a subfolder, from the parent and from a sibling path, the URI is lib/ask.ts", async () => {
    const dir = repo();
    expect(spawnSync("git", ["init", "-q"], { cwd: dir }).status).toBe(0);
    const fromLib = JSON.parse((await runCli(["check", "--today", TODAY, "--sarif"], { cwd: path.join(dir, "lib") })).stdout);
    expect(uris(fromLib)).toContain("lib/ask.ts");
    const up = JSON.parse((await runCli(["check", "..", "--today", TODAY, "--sarif"], { cwd: path.join(dir, "lib") })).stdout);
    expect(uris(up)).toContain("lib/ask.ts");
    const other = tmpDir();
    const sibling = JSON.parse((await runCli(["check", path.relative(other, dir), "--today", TODAY, "--sarif"], { cwd: other })).stdout);
    expect(uris(sibling)).toContain("lib/ask.ts");
    expect(validateSarif(fromLib)).toEqual([]);
    // The base is the repo top, as a file URI ending in a slash.
    const base = fromLib.runs[0].originalUriBaseIds["%SRCROOT%"].uri as string;
    expect(base.startsWith("file://")).toBe(true);
    expect(base.endsWith("/")).toBe(true);
    expect(fileURLToPath(base).replace(/\/$/, "")).toBe(fs.realpathSync(dir));
    // Fingerprints do not depend on where the command ran.
    const fp = (d: Json) => d.runs[0].results.map((x: Json) => x.partialFingerprints["breakdate/v1"]).sort();
    expect(fp(fromLib)).toEqual(fp(up));
  });

  test("outside git, GITHUB_WORKSPACE is the base when the scan root is inside it", async () => {
    const dir = repo();
    const doc = JSON.parse(
      (await runCli(["check", "lib", "--today", TODAY, "--sarif"], { cwd: dir, env: { GITHUB_WORKSPACE: dir } })).stdout,
    );
    expect(uris(doc)).toContain("lib/ask.ts");
    const plain = JSON.parse((await runCli(["check", "lib", "--today", TODAY, "--sarif"], { cwd: dir })).stdout);
    expect(uris(plain)).toContain("ask.ts");
  });
});
