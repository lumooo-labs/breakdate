import { join } from "node:path";
import { scan } from "@breakdate/core";
import type { VirtualFile } from "@breakdate/core";
import { DATA_AS_OF, events } from "@breakdate/data";
import { afterAll, describe, expect, it } from "vitest";
import { selectReported } from "../src/report.js";
import { buildSarif, pathToUri, providerName, sarifLevel } from "../src/sarif.js";
import { BASIC, PKG_DIR, removeTempDirs, tempDir, writeProject } from "./helpers.js";

afterAll(() => removeTempDirs());

const TODAY = "2026-12-22";
const files = (): VirtualFile[] => Object.entries(BASIC).map(([path, content]) => ({ path, content }));

interface SarifResult {
  ruleId: string;
  ruleIndex: number;
  level: string;
  message: { text: string };
  locations: { physicalLocation: { artifactLocation: { uri: string; uriBaseId: string }; region: Record<string, number> } }[];
  partialFingerprints: Record<string, string>;
  properties: Record<string, unknown>;
}
interface SarifRun {
  tool: { driver: { name: string; version: string; rules: { id: string; name: string; helpUri?: string; defaultConfiguration: { level: string } }[] } };
  columnKind: string;
  originalUriBaseIds?: Record<string, { uri: string }>;
  results: SarifResult[];
  properties: Record<string, unknown>;
}
type Sarif = { version: string; $schema: string; runs: SarifRun[] };

const base = { version: "0.1.0", prefix: "", today: TODAY, dataAsOf: DATA_AS_OF, filesScanned: 3 };

describe("buildSarif", () => {
  it("writes valid SARIF 2.1.0 with one rule per rule and event", () => {
    const r = scan(files(), { today: TODAY });
    const s = buildSarif(r.findings, { ...base, failWithin: 30 }) as Sarif;
    expect(s.version).toBe("2.1.0");
    expect(s.$schema).toContain("sarif-2.1.0");
    const run = s.runs[0]!;
    expect(run.tool.driver.name).toBe("Breakdate");
    expect(run.columnKind).toBe("utf16CodeUnits");
    expect(run.originalUriBaseIds).toBeUndefined();
    const ids = run.tool.driver.rules.map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain("model-id/openai-2027-01-14-gpt-4o");
    for (const res of run.results) expect(run.tool.driver.rules[res.ruleIndex]!.id).toBe(res.ruleId);
    const chat = run.results.find((x) => x.locations[0]!.physicalLocation.artifactLocation.uri === "src/chat.py" && x.ruleId.startsWith("model-id/"))!;
    expect(chat.level).toBe("error");
    expect(chat.locations[0]!.physicalLocation.region).toEqual({ startLine: 7, startColumn: 16, endLine: 7, endColumn: 22 });
    expect(chat.locations[0]!.physicalLocation.artifactLocation.uriBaseId).toBe("%SRCROOT%");
    expect(chat.properties).toMatchObject({ date: "2027-01-14", daysLeft: 23, confidence: "official", replacement: "gpt-6-luna" });
    expect(chat.partialFingerprints["breakdate/v1"]).toMatch(/^[0-9a-f]{32}$/);
    const rule = run.tool.driver.rules.find((x) => x.id === "model-id/openai-2027-01-14-gpt-4o")!;
    expect(rule.name).toBe("model-id");
    expect(rule.helpUri).toBe("https://developers.openai.com/api/docs/deprecations");
    expect(run.properties).toEqual({ today: TODAY, dataAsOf: DATA_AS_OF, filesScanned: 3 });
  });

  it("uses the CLI's levels: error when past or inside fail-within, warning otherwise, note for info", () => {
    const r = scan(files(), { today: TODAY });
    const s = buildSarif(r.findings, base) as Sarif;
    const levels = s.runs[0]!.results.map((x) => x.level).sort();
    expect(levels).toEqual(["warning", "warning", "warning", "warning", "warning"]);
    const f = r.findings.find((x) => x.severity === "breaks")!;
    expect(sarifLevel({ ...f, daysLeft: -1 })).toBe("error");
    expect(sarifLevel(f, 23)).toBe("error");
    expect(sarifLevel(f, 22)).toBe("warning");
    expect(sarifLevel({ ...f, severity: "changes" }, 30)).toBe("warning");
    expect(sarifLevel({ ...f, severity: "info" }, 30)).toBe("note");
  });

  it("prefixes and encodes paths, and writes the base folder", () => {
    expect(pathToUri("my app/src/a b.py")).toBe("my%20app/src/a%20b.py");
    expect(pathToUri("../x/a b.py")).toBe("../x/a%20b.py");
    const r = scan(files(), { today: TODAY });
    const s = buildSarif(r.findings, { ...base, prefix: "svc one", baseDir: "/work/repo" }) as Sarif;
    for (const res of s.runs[0]!.results) expect(res.locations[0]!.physicalLocation.artifactLocation.uri.startsWith("svc%20one/")).toBe(true);
    expect(s.runs[0]!.originalUriBaseIds).toEqual({ "%SRCROOT%": { uri: "file:///work/repo/" } });
  });

  it("is valid with no findings", () => {
    const s = buildSarif([], base) as Sarif;
    expect(s.runs[0]!.results).toEqual([]);
    expect(s.runs[0]!.tool.driver.rules).toEqual([]);
  });
});

// The CLI's SARIF builder, loaded from its source at test time. A computed path keeps it out of this package's
// typecheck, so a CLI edit in progress cannot break the action's build, only this comparison.
const CLI_SRC = join(PKG_DIR, "..", "cli", "src");
async function cli(): Promise<{
  buildReport: (r: unknown, o: Record<string, unknown>) => { tool: { version: string } };
  checkSarif: (r: unknown, o: { baseDir?: string }) => unknown;
  providerName: (slug: string) => string;
}> {
  const load = (rel: string) => import(/* @vite-ignore */ join(CLI_SRC, rel));
  const [model, sarif, util] = await Promise.all([load("report/model.ts"), load("report/sarif.ts"), load("util.ts")]);
  return { buildReport: model.buildReport, checkSarif: sarif.checkSarif, providerName: util.providerName };
}

/** Old and new model IDs from several providers, so the comparison covers past dates, notes and many rules. */
const MIXED: Record<string, string> = {
  ...BASIC,
  "src/legacy.py": [
    "from openai import OpenAI",
    "client = OpenAI()",
    'client.completions.create(model="text-davinci-003", prompt="x")',
    'client.chat.completions.create(model="gpt-4o", temperature=0)',
    'client.chat.completions.create(model="gpt-4o", top_p=1)',
    "",
  ].join("\n"),
  "config/models.yaml": "chat: gpt-4.1\nsmall: gpt-4.1-mini\n",
};

describe("SARIF matches the CLI", () => {
  const cases: { name: string; within?: number; failWithin?: number; sub?: string }[] = [
    { name: "no options" },
    { name: "fail-within 30", failWithin: 30 },
    { name: "within 7 and fail-within 30", within: 7, failWithin: 30 },
    { name: "a subfolder", failWithin: 30, sub: "services/api" },
  ];
  for (const c of cases) {
    it(`gives the same SARIF as breakdate check --sarif: ${c.name}`, async () => {
      const { buildReport, checkSarif } = await cli();
      const ws = tempDir("parity");
      const rootDir = c.sub ? join(ws, c.sub) : ws;
      writeProject(rootDir, MIXED);
      const vfiles = Object.entries(MIXED).map(([path, content]) => ({ path, content }));
      const full = scan(vfiles, { today: TODAY });
      expect(new Set(full.findings.map((f) => `${f.ruleId}/${f.eventId}`)).size).toBeGreaterThan(3);
      const opts: Record<string, unknown> = { today: TODAY, root: ".", rootDir, prefix: "", includeDocs: false, ignore: [], filesSkippedBeforeScan: 0 };
      if (c.within !== undefined) opts.withinDays = c.within;
      if (c.failWithin !== undefined) opts.failWithinDays = c.failWithin;
      const report = buildReport(full, opts);
      const theirs = checkSarif(report, { baseDir: ws });

      const { result } = selectReported(full, c.within, c.failWithin);
      const ours = buildSarif(result.findings, {
        version: report.tool.version,
        prefix: c.sub ?? "",
        baseDir: ws,
        failWithin: c.failWithin,
        today: TODAY,
        dataAsOf: DATA_AS_OF,
        filesScanned: full.filesScanned,
      });
      // Same JSON text: same fields, same order, same rule ids and fingerprints.
      expect(JSON.stringify(ours, null, 2)).toBe(JSON.stringify(theirs, null, 2));
    });
  }

  it("names every provider in the dataset the way the CLI does", async () => {
    const { providerName: cliName } = await cli();
    for (const p of new Set(events.map((e) => e.provider))) expect(providerName(p)).toBe(cliName(p));
  });
});
