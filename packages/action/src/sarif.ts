// SARIF 2.1.0 output for GitHub code scanning (github/codeql-action/upload-sarif).
// The output matches the CLI's `breakdate check --sarif` (packages/cli/src/report/sarif.ts) field for
// field: same rule ids ("<rule>/<event id>"), levels, regions and fingerprints. Code scanning keys alerts on
// rule id and fingerprint, so a team can switch between the CLI and the action without alerts closing and
// reopening. test/sarif.test.ts compares the two builders on the same scan.
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { formatDate } from "@breakdate/core";
import type { Finding } from "@breakdate/core";
import { getEvent } from "@breakdate/data";
import type { BreakEvent } from "@breakdate/data";
import { joinPath } from "./report.js";

export const INFORMATION_URI = "https://github.com/lumooo-labs/breakdate";

export type SarifLevel = "error" | "warning" | "note";

/**
 * Level for one finding, as in the CLI:
 * error: it breaks and is already past or due inside fail-within;
 * warning: it breaks later, or it changes behaviour or price;
 * note: information only.
 */
export function sarifLevel(f: Finding, failWithin?: number): SarifLevel {
  if (f.severity === "info") return "note";
  if (f.severity === "breaks" && (f.daysLeft < 0 || (failWithin !== undefined && f.daysLeft <= failWithin))) return "error";
  return "warning";
}

const RULE_KIND: Record<string, string> = {
  "model-id": "Model shuts down",
  "fine-tune-id": "Fine-tune shuts down",
  endpoint: "Endpoint shuts down",
};

/**
 * Display names for provider slugs. A copy of the CLI's providerName (packages/cli/src/util.ts) until it moves
 * to a shared package. test/sarif.test.ts fails if the two give different names for any provider in the dataset.
 */
const PROVIDER_NAMES: Record<string, string> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  google: "Google",
  "google-vertex": "Vertex AI",
  "google-cloud": "Google Cloud",
  mistral: "Mistral",
  "aws-bedrock": "Amazon Bedrock",
  aws: "AWS",
  "azure-openai": "Azure OpenAI",
  cohere: "Cohere",
  github: "GitHub",
  cloudflare: "Cloudflare",
  netlify: "Netlify",
  heroku: "Heroku",
  firebase: "Firebase",
  stripe: "Stripe",
  twilio: "Twilio",
  atlassian: "Atlassian",
  auth0: "Auth0",
  circleci: "CircleCI",
  railway: "Railway",
  "val-town": "Val Town",
  "lemon-squeezy": "Lemon Squeezy",
  reddit: "Reddit",
  sourcegraph: "Sourcegraph",
  pipedream: "Pipedream",
  leancloud: "LeanCloud",
  dashscope: "DashScope",
  abliteration: "Abliteration",
  gadget: "Gadget",
  instant: "Instant",
};

/** Display name for a provider slug. Unknown slugs become title case: "val-town" -> "Val Town". */
export function providerName(slug: string): string {
  const known = PROVIDER_NAMES[slug];
  if (known) return known;
  return slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join(" ");
}

function confidenceLabel(c: "official" | "tracker"): string {
  return c === "official" ? "official" : "reported, check vendor";
}

/** URI reference for a POSIX path: each segment percent-encoded. */
export function pathToUri(path: string): string {
  return path
    .split("/")
    .map((s) => (s === ".." || s === "." ? s : encodeURIComponent(s)))
    .join("/");
}

export interface SarifOptions {
  version: string;
  /** Path from baseDir to the scanned folder, POSIX style ("" when they are the same). */
  prefix: string;
  /**
   * Absolute folder the result URIs are relative to: the git work tree top, as code scanning expects.
   * Written as originalUriBaseIds, as the CLI does. Left out when not given.
   */
  baseDir?: string;
  failWithin?: number;
  today: string;
  dataAsOf: string;
  filesScanned: number;
  /** Look up an event. Defaults to the bundled dataset. */
  eventFor?: (id: string) => BreakEvent | undefined;
}

interface Located {
  f: Finding;
  file: string;
  event: BreakEvent | undefined;
  sourceUrl?: string;
}

/** Date, event, file, line, column, rule: the CLI report's order, which also fixes rule order and fingerprints. */
function compare(a: Located, b: Located): number {
  if (a.f.date !== b.f.date) return a.f.date < b.f.date ? -1 : 1;
  if (a.f.eventId !== b.f.eventId) return a.f.eventId < b.f.eventId ? -1 : 1;
  if (a.file !== b.file) return a.file < b.file ? -1 : 1;
  if (a.f.line !== b.f.line) return a.f.line - b.f.line;
  if (a.f.column !== b.f.column) return a.f.column - b.f.column;
  return a.f.ruleId < b.f.ruleId ? -1 : a.f.ruleId > b.f.ruleId ? 1 : 0;
}

export function buildSarif(findings: Finding[], opts: SarifOptions): object {
  const eventFor = opts.eventFor ?? getEvent;
  const located: Located[] = findings
    .map((f) => {
      const event = eventFor(f.eventId);
      const x: Located = { f, file: joinPath(opts.prefix, f.file), event };
      const src = event?.sources[0]?.url;
      if (src) x.sourceUrl = src;
      return x;
    })
    .sort(compare);

  const rules: Record<string, unknown>[] = [];
  const ruleIndex = new Map<string, number>();
  const occurrences = new Map<string, number>();
  const results = located.map(({ f, file, event, sourceUrl }) => {
    const id = `${f.ruleId}/${f.eventId}`;
    let idx = ruleIndex.get(id);
    if (idx === undefined) {
      idx = rules.length;
      ruleIndex.set(id, idx);
      const eventTitle = event?.title ?? f.eventId;
      const summary = event?.summary ?? f.message;
      const facts = [
        `Date: ${formatDate(f.date)} (${confidenceLabel(f.confidence)})`,
        event ? `Provider: ${providerName(event.provider)}` : "",
        f.replacement ? `Replacement: ${f.replacement}` : "",
        sourceUrl ? `Source: ${sourceUrl}` : "",
        f.docsUrl && f.docsUrl !== sourceUrl ? `Docs: ${f.docsUrl}` : "",
      ].filter((x) => x !== "");
      const title = `${RULE_KIND[f.ruleId] ? eventTitle : `${f.ruleId}: ${eventTitle}`} (${formatDate(f.date)})`;
      rules.push({
        id,
        name: f.ruleId,
        shortDescription: { text: title },
        fullDescription: { text: summary },
        helpUri: f.docsUrl ?? sourceUrl ?? INFORMATION_URI,
        help: {
          text: [summary, "", ...facts].join("\n"),
          markdown: [summary, "", ...facts.map((x) => `- ${x}`)].join("\n"),
        },
        defaultConfiguration: { level: sarifLevel(f, opts.failWithin) },
        properties: {
          tags: ["breakdate", f.ruleId, ...(event ? [event.provider, event.kind] : [])],
          eventId: f.eventId,
          date: f.date,
          confidence: f.confidence,
        },
      });
    }
    const fpBase = `${file}\u0000${id}\u0000${f.match}`;
    const n = (occurrences.get(fpBase) ?? 0) + 1;
    occurrences.set(fpBase, n);
    return {
      ruleId: id,
      ruleIndex: idx,
      level: sarifLevel(f, opts.failWithin),
      message: { text: f.message },
      locations: [
        {
          physicalLocation: {
            artifactLocation: { uri: pathToUri(file), uriBaseId: "%SRCROOT%" },
            region: { startLine: f.line, startColumn: f.column, endLine: f.line, endColumn: f.column + Math.max(1, f.match.length) },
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
        ...(sourceUrl ? { sourceUrl } : {}),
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
            version: opts.version,
            semanticVersion: opts.version,
            informationUri: INFORMATION_URI,
            rules,
          },
        },
        ...(opts.baseDir ? { originalUriBaseIds: { "%SRCROOT%": { uri: pathToFileURL(opts.baseDir).href.replace(/\/?$/, "/") } } } : {}),
        columnKind: "utf16CodeUnits",
        results,
        properties: { today: opts.today, dataAsOf: opts.dataAsOf, filesScanned: opts.filesScanned },
      },
    ],
  };
}
