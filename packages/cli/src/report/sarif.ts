// SARIF 2.1.0 for GitHub code scanning and other SARIF viewers.
// One rule per finding type and event, so alerts read like "OpenAI shuts down gpt-4o (14 Jan 2027)".
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { REPO_URL } from "../config.js";
import { relativeTo } from "../files.js";
import { confidenceLabel, formatDate, providerName } from "../util.js";
import type { CheckReport, ReportFinding } from "./model.js";

export interface SarifOptions {
  /**
   * Folder the result URIs are relative to: the git work tree top, so GitHub code scanning can map each
   * alert to a file in the repo. Defaults to the scan root.
   */
  baseDir?: string;
}

export type SarifLevel = "error" | "warning" | "note";

/**
 * Level for one finding:
 * error: it breaks and is already past or due inside the --fail-within window;
 * warning: it breaks later, or it changes behaviour or price;
 * note: information only.
 */
export function sarifLevel(f: ReportFinding, failWithinDays: number | undefined): SarifLevel {
  if (f.severity === "info") return "note";
  if (f.severity === "breaks" && (f.daysLeft < 0 || (failWithinDays !== undefined && f.daysLeft <= failWithinDays))) return "error";
  return "warning";
}

function ruleIdFor(f: ReportFinding): string {
  return `${f.ruleId}/${f.eventId}`;
}

const RULE_KIND: Record<string, string> = {
  "model-id": "Model shuts down",
  "fine-tune-id": "Fine-tune shuts down",
  endpoint: "Endpoint shuts down",
};

/** URI reference for a POSIX path: each segment percent-encoded. */
export function pathToUri(p: string): string {
  return p
    .split("/")
    .map((s) => (s === ".." || s === "." ? s : encodeURIComponent(s)))
    .join("/");
}

export function checkSarif(r: CheckReport, o: SarifOptions = {}): unknown {
  const baseDir = o.baseDir ?? r.rootDir;
  const uriPath = (f: ReportFinding) => relativeTo(baseDir, r.rootDir, f.file);
  const rules: Record<string, unknown>[] = [];
  const ruleIndex = new Map<string, number>();
  const failWithin = r.options.failWithinDays;
  const occurrences = new Map<string, number>();
  const eventsById = new Map(r.groups.flatMap((g) => g.events).map((e) => [e.id, e]));
  const results = r.findings.map((f) => {
    const id = ruleIdFor(f);
    let idx = ruleIndex.get(id);
    if (idx === undefined) {
      idx = rules.length;
      ruleIndex.set(id, idx);
      const rev = eventsById.get(f.eventId);
      const ev = rev?.event;
      const helpUri = f.docsUrl ?? f.sourceUrl ?? REPO_URL;
      const summary = ev?.summary ?? f.message;
      const facts = [
        `Date: ${formatDate(f.date)} (${confidenceLabel(f.confidence)})`,
        ev ? `Provider: ${providerName(ev.provider)}` : "",
        f.replacement ? `Replacement: ${f.replacement}` : "",
        f.sourceUrl ? `Source: ${f.sourceUrl}` : "",
        f.docsUrl && f.docsUrl !== f.sourceUrl ? `Docs: ${f.docsUrl}` : "",
      ].filter((x) => x !== "");
      const title = `${RULE_KIND[f.ruleId] ? (rev?.title ?? f.eventId) : `${f.ruleId}: ${rev?.title ?? f.eventId}`} (${formatDate(f.date)})`;
      rules.push({
        id,
        name: f.ruleId,
        shortDescription: { text: title },
        fullDescription: { text: summary },
        helpUri,
        help: {
          text: [summary, "", ...facts].join("\n"),
          markdown: [summary, "", ...facts.map((x) => `- ${x}`)].join("\n"),
        },
        defaultConfiguration: { level: sarifLevel(f, failWithin) },
        properties: {
          tags: ["breakdate", f.ruleId, ...(ev ? [ev.provider, ev.kind] : [])],
          eventId: f.eventId,
          date: f.date,
          confidence: f.confidence,
        },
      });
    }
    const file = uriPath(f);
    const fpBase = `${file}\u0000${id}\u0000${f.match}`;
    const n = (occurrences.get(fpBase) ?? 0) + 1;
    occurrences.set(fpBase, n);
    return {
      ruleId: id,
      ruleIndex: idx,
      level: sarifLevel(f, failWithin),
      message: { text: f.message },
      locations: [
        {
          physicalLocation: {
            artifactLocation: { uri: pathToUri(file), uriBaseId: "%SRCROOT%" },
            region: { startLine: f.line, startColumn: f.column, endLine: f.line, endColumn: f.endColumn },
          },
        },
      ],
      partialFingerprints: {
        "breakdate/v1": createHash("sha256").update(`${fpBase}\u0000${n}`).digest("hex").slice(0, 32),
      },
      properties: {
        severity: f.severity,
        date: f.date,
        daysLeft: f.daysLeft,
        fixable: f.fixable,
        confidence: f.confidence,
        context: f.context,
        ...(f.replacement ? { replacement: f.replacement } : {}),
        ...(f.sourceUrl ? { sourceUrl: f.sourceUrl } : {}),
      },
    };
  });
  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "Breakdate",
            version: r.tool.version,
            semanticVersion: r.tool.version,
            informationUri: REPO_URL,
            rules,
          },
        },
        originalUriBaseIds: { "%SRCROOT%": { uri: pathToFileURL(baseDir).href.replace(/\/?$/, "/") } },
        columnKind: "utf16CodeUnits",
        results,
        properties: { today: r.today, dataAsOf: r.tool.dataAsOf, filesScanned: r.filesScanned },
      },
    ],
  };
}

export function renderSarif(r: CheckReport, o: SarifOptions = {}): string {
  return JSON.stringify(checkSarif(r, o), null, 2) + "\n";
}
