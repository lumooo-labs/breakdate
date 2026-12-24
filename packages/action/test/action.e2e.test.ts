// Runs the built bundle (dist/index.js) in a child process, the way GitHub runs it.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BASIC, CLEAN, ensureBundle, removeTempDirs, runAction, tempDir, writeProject } from "./helpers.js";

afterAll(() => removeTempDirs());

const T = { timeout: 60_000 };

function basicProject(extra: Record<string, string | Buffer> = {}): string {
  return writeProject(tempDir("basic"), { ...BASIC, ...extra });
}

beforeAll(() => ensureBundle(), 120_000);

describe("action bundle", () => {
  it("fails inside fail-within, with errors, outputs, a summary and SARIF", T, () => {
    const ws = basicProject({
      "node_modules/pkg/index.js": 'module.exports = "gpt-4o";\n',
      "dist/out.js": 'const m = "gpt-4o";\n',
      "package-lock.json": '{ "name": "gpt-4o" }\n',
    });
    const r = runAction({ workspace: ws, inputs: { "fail-within": "30d", sarif: "reports/breakdate.sarif" } });
    expect(r.code).toBe(1);
    expect(r.outputs).toEqual({ "earliest-date": "2027-01-14", "days-left": "23", findings: "5", breaking: "3" });

    const fileErrors = r.annotations.filter((a) => a.level === "error" && a.props.file);
    expect(fileErrors.map((a) => `${a.props.file}:${a.props.line}`).sort()).toEqual([".env.example:1", "src/agent.ts:5", "src/chat.py:7"]);
    const chat = fileErrors.find((a) => a.props.file === "src/chat.py")!;
    expect(chat.props.col).toBe("16");
    expect(chat.props.endColumn).toBe("21");
    expect(chat.props.title).toBe("Breaks on 14 Jan 2027, 23 days left");
    expect(chat.message).toContain("gpt-4o stops working on 14 Jan 2027");
    expect(chat.message).toContain("npx breakdate fix");
    expect(chat.message).toContain("https://developers.openai.com/api/docs/deprecations");

    const notices = r.annotations.filter((a) => a.level === "notice");
    expect(notices.map((a) => `${a.props.file}:${a.props.line}`).sort()).toEqual(["src/agent.ts:6", "src/chat.py:8"]);
    expect(r.annotations.filter((a) => a.level === "warning")).toHaveLength(0);

    const failure = r.annotations.find((a) => a.level === "error" && !a.props.file)!;
    expect(failure.message).toBe("3 lines break within 30 days, first on 14 Jan 2027 (23 days left). Run npx breakdate fix to fix the safe cases.");

    // Vendored folders, build output and lockfiles are never reported.
    expect(r.stdout).not.toContain("node_modules/pkg");
    expect(r.stdout).not.toContain("dist/out.js");
    expect(r.stdout).not.toContain("package-lock.json");

    expect(r.summary).toContain("## Breakdate: 3 lines break, the first on 14 Jan 2027 (23 days left)");
    expect(r.summary).toContain("### 14 Jan 2027: 23 days left");
    expect(r.summary).toContain("| OpenAI shuts down gpt-4o | 1 breaking, 1 other | [Deprecations (OpenAI API docs)](https://developers.openai.com/api/docs/deprecations)");
    expect(r.summary).toContain("**This check failed:**");
    expect(r.summary).not.toMatch(/[\u2013\u2014]/);

    const sarif = JSON.parse(readFileSync(join(ws, "reports/breakdate.sarif"), "utf8"));
    expect(sarif.version).toBe("2.1.0");
    const results = sarif.runs[0].results;
    expect(results).toHaveLength(5);
    const levels = results.map((x: { level: string }) => x.level).sort();
    // The CLI's SARIF levels: breaking lines inside fail-within are errors, parameter changes are warnings.
    expect(levels).toEqual(["error", "error", "error", "warning", "warning"]);
    // Results come in the CLI's order: date, then event, then file.
    const uris = results.map((x: { locations: { physicalLocation: { artifactLocation: { uri: string } } }[] }) => x.locations[0]!.physicalLocation.artifactLocation.uri);
    expect(uris).toContain(".env.example");
    const env = results[uris.indexOf(".env.example")];
    expect(env.ruleId).toBe("model-id/openai-2027-01-14-gpt-4o-mini");
  });

  it("only warns when fail-within is empty, and exits 0", T, () => {
    const r = runAction({ workspace: basicProject() });
    expect(r.code).toBe(0);
    expect(r.annotations.filter((a) => a.level === "warning")).toHaveLength(3);
    expect(r.annotations.filter((a) => a.level === "error")).toHaveLength(0);
    expect(r.outputs.breaking).toBe("3");
    expect(r.summary).not.toContain("This check fails");
  });

  it("passes when the break date is outside fail-within", T, () => {
    const r = runAction({ workspace: basicProject(), inputs: { "fail-within": "7d" } });
    expect(r.code).toBe(0);
    expect(r.annotations.filter((a) => a.level === "error")).toHaveLength(0);
    expect(r.annotations.filter((a) => a.level === "warning")).toHaveLength(3);
    expect(r.summary).toContain("This check fails when a line breaks within 7 days. Nothing does yet.");
  });

  it("accepts weeks in fail-within", T, () => {
    const r = runAction({ workspace: basicProject(), inputs: { "fail-within": "4w" } });
    expect(r.code).toBe(1);
  });

  it("within hides dates further away", T, () => {
    const r = runAction({ workspace: basicProject(), inputs: { within: "10d" } });
    expect(r.code).toBe(0);
    expect(r.outputs).toEqual({ "earliest-date": "", "days-left": "", findings: "0", breaking: "0" });
    expect(r.annotations).toHaveLength(0);
    expect(r.summary).toContain("Only dates within 10 days are listed, plus any already past. 5 later lines are not listed.");
    expect(r.stdout).toContain("5 more findings are after the within window (10 days) and not reported.");
  });

  it("within smaller than fail-within still fails on a line inside fail-within (ACT-1)", T, () => {
    // The lines break on 14 Jan 2027, 23 days out: outside within 7d, inside fail-within 30d.
    const r = runAction({ workspace: basicProject(), inputs: { within: "7d", "fail-within": "30d" } });
    expect(r.code).toBe(1);
    expect(r.outputs).toEqual({ "earliest-date": "2027-01-14", "days-left": "23", findings: "3", breaking: "3" });
    const fileErrors = r.annotations.filter((a) => a.level === "error" && a.props.file);
    expect(fileErrors.map((a) => a.props.file).sort()).toEqual([".env.example", "src/agent.ts", "src/chat.py"]);
    const failure = r.annotations.find((a) => a.level === "error" && !a.props.file)!;
    expect(failure.message).toBe("3 lines break within 30 days, first on 14 Jan 2027 (23 days left). Run npx breakdate fix to fix the safe cases.");
    expect(r.summary).toContain("**This check failed:**");
    expect(r.summary).not.toContain("Nothing does yet");
    expect(r.summary).toContain("plus any already past and any that make this check fail. 2 later lines are not listed.");
    // Same answer as with fail-within alone.
    expect(runAction({ workspace: basicProject(), inputs: { "fail-within": "30d" } }).code).toBe(1);
  });

  it("ignore skips fixtures, so fail-within can pass on code that keeps old IDs on purpose (ACT-2)", T, () => {
    const fixture = 'client.chat.completions.create(model="gpt-4o")\n';
    const ws = writeProject(tempDir("ignore"), { ...CLEAN, "tests/fixtures/sample.py": fixture, "examples/demo/run.py": fixture });
    const failing = runAction({ workspace: ws, inputs: { "fail-within": "30d" } });
    expect(failing.code).toBe(1);
    const r = runAction({ workspace: ws, inputs: { "fail-within": "30d", ignore: "tests/fixtures\nexamples/**" } });
    expect(r.code).toBe(0);
    expect(r.outputs.findings).toBe("0");
    expect(r.stdout).toContain("Ignoring paths that match: tests/fixtures, examples/**");
    expect(r.summary).toContain("Skipped 2 (vendored, build, lockfile, binary, large, ignored or docs)");
    const commas = runAction({ workspace: ws, inputs: { "fail-within": "30d", ignore: "fixtures, examples" } });
    expect(commas.code).toBe(0);
    const bad = runAction({ workspace: ws, inputs: { ignore: "!tests" } });
    expect(bad.code).toBe(1);
    expect(bad.stdout).toContain('Input "ignore" does not support patterns that start with "!"');
  });

  it("annotates the next break date before old past dates (ACT-3)", T, () => {
    const files: Record<string, string> = { ...BASIC };
    for (let i = 0; i < 12; i++) files[`legacy/old${String(i).padStart(2, "0")}.py`] = 'client.completions.create(model="text-davinci-003", prompt="x")\n';
    const r = runAction({ workspace: writeProject(tempDir("old"), files), inputs: { "fail-within": "30d" } });
    expect(r.code).toBe(1);
    const fileErrors = r.annotations.filter((a) => a.level === "error" && a.props.file);
    expect(fileErrors).toHaveLength(9);
    expect(fileErrors.slice(0, 3).map((a) => a.props.title)).toEqual(Array(3).fill("Breaks on 14 Jan 2027, 23 days left"));
    expect(fileErrors[3]!.props.title).toMatch(/^Broke on /);
    const failure = r.annotations.find((a) => a.level === "error" && !a.props.file)!;
    expect(failure.message).toMatch(/^15 lines break within 30 days: 3 still to come, the next on 14 Jan 2027 \(23 days left\), and 12 already past their date\./);
    expect(r.summary).toContain("## Breakdate: 15 lines break, the next on 14 Jan 2027 (23 days left), 12 already past");
    expect(r.summary.indexOf("### 14 Jan 2027")).toBeLessThan(r.summary.search(/### \d+ \w+ 202[345]:/));
  });

  it("annotation columns ignore a byte order mark, as the CLI does (ACT-4)", T, () => {
    const ws = writeProject(tempDir("bom"), {
      "cfg.py": Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('MODEL = "gpt-4o"\nclient.chat.completions.create(model=MODEL)\n')]),
    });
    const r = runAction({ workspace: ws, inputs: { sarif: "out.sarif" } });
    const a = r.annotations.find((x) => x.props.file === "cfg.py" && x.props.line === "1")!;
    expect(a.props.col).toBe("10");
    const sarif = JSON.parse(readFileSync(join(ws, "out.sarif"), "utf8"));
    const res = sarif.runs[0].results.find((x: { locations: { physicalLocation: { region: { startLine: number } } }[] }) => x.locations[0]!.physicalLocation.region.startLine === 1);
    expect(res.locations[0].physicalLocation.region.startColumn).toBe(10);
  });

  it("refuses a path or sarif input outside the checkout (ACT-5)", T, () => {
    const parent = tempDir("outside");
    const ws = writeProject(join(parent, "repo"), CLEAN);
    const other = writeProject(join(parent, "other"), BASIC);
    for (const path of ["../other", other]) {
      const r = runAction({ workspace: ws, inputs: { path } });
      expect(r.code).toBe(1);
      expect(r.stdout).toContain(`The path input "${path}" points outside the checkout`);
      expect(r.annotations.filter((a) => a.props.file)).toHaveLength(0);
    }
    const s = runAction({ workspace: ws, inputs: { sarif: "../x.sarif" } });
    expect(s.code).toBe(1);
    expect(s.stdout).toContain('The sarif input "../x.sarif" points outside the checkout');
    expect(existsSync(join(parent, "x.sarif"))).toBe(false);
    try {
      symlinkSync(other, join(ws, "linked"));
      symlinkSync(join(parent, "y.sarif"), join(ws, "y.sarif"));
    } catch {
      return; // symlinks not allowed here
    }
    const linked = runAction({ workspace: ws, inputs: { path: "linked" } });
    expect(linked.code).toBe(1);
    expect(linked.stdout).toContain("points outside the checkout");
    const linkedSarif = runAction({ workspace: ws, inputs: { sarif: "y.sarif" } });
    expect(linkedSarif.code).toBe(1);
    expect(existsSync(join(parent, "y.sarif"))).toBe(false);
    // A relative path that only looks odd but stays inside is fine.
    expect(runAction({ workspace: ws, inputs: { path: `../${basename(ws)}`, sarif: `./a/../b.sarif` } }).code).toBe(0);
    expect(relative(ws, join(ws, "b.sarif"))).toBe("b.sarif");
    expect(existsSync(join(ws, "b.sarif"))).toBe(true);
  });

  it("ends the summary with the alerts link, which tips: false and BREAKDATE_NO_TIPS turn off (BIZ-18)", T, () => {
    const on = runAction({ workspace: basicProject() });
    expect(on.summary.trimEnd().split("\n").pop()).toBe(
      "Watch this repo: get an email 30, 7 and 1 day before its first break date. Free for public repos: [https://breakdate.dev/alerts](https://breakdate.dev/alerts)",
    );
    // No annotation mentions the site.
    for (const a of on.annotations) expect(a.message).not.toContain("breakdate.dev");
    const clean = runAction({ workspace: writeProject(tempDir("tipclean"), CLEAN) });
    expect(clean.summary).toContain("https://breakdate.dev/alerts");
    const site = runAction({ workspace: basicProject(), env: { BREAKDATE_SITE_URL: "https://staging.example.com/" } });
    expect(site.summary).toContain("[https://staging.example.com/alerts](https://staging.example.com/alerts)");
    expect(runAction({ workspace: basicProject(), inputs: { tips: "false" } }).summary).not.toContain("breakdate.dev");
    expect(runAction({ workspace: basicProject(), env: { BREAKDATE_NO_TIPS: "1" } }).summary).not.toContain("breakdate.dev");
  });

  it("reports past dates with a negative days-left", T, () => {
    const r = runAction({ workspace: basicProject(), today: "2027-01-20", inputs: { "fail-within": "0d" } });
    expect(r.code).toBe(1);
    expect(r.outputs["days-left"]).toBe("-6");
    expect(r.summary).toContain("### 14 Jan 2027: 6 days ago");
    const failure = r.annotations.find((a) => a.level === "error" && !a.props.file)!;
    expect(failure.message).toContain("already past since 14 Jan 2027");
  });

  it("a clean project passes with empty date outputs", T, () => {
    const r = runAction({ workspace: writeProject(tempDir("clean"), CLEAN), inputs: { "fail-within": "30d" } });
    expect(r.code).toBe(0);
    expect(r.outputs).toEqual({ "earliest-date": "", "days-left": "", findings: "0", breaking: "0" });
    expect(r.annotations).toHaveLength(0);
    expect(r.summary).toContain("## Breakdate: no breaking lines found");
  });

  it("an empty folder passes", T, () => {
    const ws = tempDir("empty");
    const r = runAction({ workspace: ws });
    expect(r.code).toBe(0);
    expect(r.outputs.findings).toBe("0");
  });

  it("include-docs scans Markdown", T, () => {
    const off = runAction({ workspace: basicProject() });
    expect(off.stdout).not.toContain("README.md");
    const on = runAction({ workspace: basicProject(), inputs: { "include-docs": "true" } });
    expect(on.stdout).toContain("README.md");
  });

  it("summary false writes no summary", T, () => {
    const r = runAction({ workspace: basicProject(), inputs: { summary: "false" } });
    expect(r.code).toBe(0);
    expect(r.summary).toBe("");
    expect(r.outputs.breaking).toBe("3");
  });

  it("caps annotations per kind and says how many were left out", T, () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 25; i++) files[`src/m${String(i).padStart(2, "0")}.py`] = `MODEL = "gpt-4o"\nclient.chat.completions.create(model=MODEL)\n`;
    const ws = writeProject(tempDir("many"), files);
    const r = runAction({ workspace: ws, inputs: { "fail-within": "30d" } });
    expect(r.code).toBe(1);
    const fileErrors = r.annotations.filter((a) => a.level === "error" && a.props.file);
    expect(Number(r.outputs.breaking)).toBeGreaterThanOrEqual(25);
    // 9 file errors plus the failure message: GitHub shows 10 errors per step.
    expect(fileErrors).toHaveLength(9);
    expect(r.annotations.filter((a) => a.level === "error")).toHaveLength(10);
    expect(r.stdout).toContain(`Annotations show 9 of ${r.outputs.breaking} errors`);
    expect(r.summary).toContain(`Annotations show 9 of ${r.outputs.breaking} errors`);
  });

  it("prefixes file paths when path is a subfolder", T, () => {
    const ws = tempDir("sub");
    writeProject(join(ws, "services/api"), BASIC);
    writeProject(ws, { "other/x.py": 'client.chat.completions.create(model="gpt-4o")\n' });
    const r = runAction({ workspace: ws, inputs: { path: "services/api", sarif: "out.sarif" } });
    expect(r.code).toBe(0);
    const files = r.annotations.map((a) => a.props.file).filter(Boolean);
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) expect(f!.startsWith("services/api/")).toBe(true);
    expect(r.stdout).not.toContain("other/x.py");
    const sarif = JSON.parse(readFileSync(join(ws, "out.sarif"), "utf8"));
    expect(sarif.runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri.startsWith("services/api/")).toBe(true);
  });

  it("uses git ls-files when the folder is a git work tree", T, () => {
    const ws = basicProject({ ".gitignore": "generated/\n", "generated/models.py": 'client.chat.completions.create(model="gpt-4o")\n' });
    const git = spawnSync("git", ["init", "-q"], { cwd: ws });
    if (git.status !== 0) return; // git not installed: the walk is covered by the other tests
    const r = runAction({ workspace: ws });
    expect(r.stdout).toContain("with git ls-files");
    expect(r.stdout).not.toContain("generated/models.py");
    expect(r.outputs.breaking).toBe("3");

    const walked = runAction({ workspace: basicProject({ "generated/models.py": 'client.chat.completions.create(model="gpt-4o")\n' }) });
    expect(walked.stdout).toContain("with a folder walk");
    expect(walked.stdout).toContain("generated/models.py");
  });

  it("does not follow symlinks out of the checkout", T, () => {
    const outside = writeProject(tempDir("outside"), { "secret.py": 'client.chat.completions.create(model="gpt-4o")\n' });
    const ws = writeProject(tempDir("links"), CLEAN);
    try {
      symlinkSync(join(outside, "secret.py"), join(ws, "linked.py"));
      symlinkSync(outside, join(ws, "linkdir"));
    } catch {
      return; // symlinks not allowed here
    }
    const r = runAction({ workspace: ws });
    expect(r.outputs.findings).toBe("0");
  });

  it("links summary rows to the commit on GitHub", T, () => {
    const r = runAction({
      workspace: basicProject(),
      env: { GITHUB_REPOSITORY: "acme/app", GITHUB_SHA: "0123456789abcdef0123456789abcdef01234567", GITHUB_SERVER_URL: "https://github.com" },
    });
    expect(r.summary).toContain("[src/chat.py:7](https://github.com/acme/app/blob/0123456789abcdef0123456789abcdef01234567/src/chat.py#L7)");
  });

  it("fails with a clear message on a bad input", T, () => {
    const r = runAction({ workspace: basicProject(), inputs: { "fail-within": "soon" } });
    expect(r.code).toBe(1);
    expect(r.stdout).toContain('::error::Input "fail-within" must look like 30d, 4w or 30. Got "soon".');
  });

  it("fails with a clear message when path is missing", T, () => {
    const r = runAction({ workspace: basicProject(), inputs: { path: "nope" } });
    expect(r.code).toBe(1);
    expect(r.stdout).toContain('The path input "nope" is not a folder in this checkout.');
  });

  it("skips binary files and creates the SARIF folder", T, () => {
    const ws = writeProject(tempDir("bin"), {
      ...CLEAN,
      "data/blob.dat": Buffer.concat([Buffer.from('model="gpt-4o"'), Buffer.from([0, 1, 2, 3])]),
    });
    const r = runAction({ workspace: ws, inputs: { sarif: "deep/nested/breakdate.sarif" } });
    expect(r.code).toBe(0);
    expect(r.outputs.findings).toBe("0");
    expect(existsSync(join(ws, "deep/nested/breakdate.sarif"))).toBe(true);
  });

  it("works when the summary and output files are not set", T, () => {
    const ws = basicProject();
    mkdirSync(join(ws, "x"), { recursive: true });
    const r = runAction({ workspace: ws, env: { GITHUB_STEP_SUMMARY: "", GITHUB_OUTPUT: "" } });
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("No job summary written");
  });
});
