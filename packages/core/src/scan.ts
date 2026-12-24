import { events as defaultEvents } from "@breakdate/data";
import { Project, analyzeFile } from "./analyze.js";
import type { Finding, ScanOptions, ScanResult, VirtualFile } from "./contract.js";
import { isoToDayNumber } from "./dates.js";
import { indexFor } from "./match.js";
import { basename, matchesIgnore, normalizePath, skipReason } from "./paths.js";

const SEVERITY_ORDER = { breaks: 0, changes: 1, info: 2 } as const;

export function compareFindings(a: Finding, b: Finding): number {
  if (a.file !== b.file) return a.file < b.file ? -1 : 1;
  if (a.line !== b.line) return a.line - b.line;
  if (a.column !== b.column) return a.column - b.column;
  const s = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
  if (s) return s;
  if (a.ruleId !== b.ruleId) return a.ruleId < b.ruleId ? -1 : 1;
  return a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0;
}

const SEVERITY_RANK = { breaks: 3, changes: 2, info: 0 } as const;
/** A line to check by hand says more than a note, and less than a break. */
const rankOf = (f: Finding): number => (f.check ? 1 : SEVERITY_RANK[f.severity]);

/**
 * One finding per model, event and rule on a line: `{ label: "gpt-4o", name: "gpt-4o" }` counts once. Findings that
 * Breakdate can fix are always kept (each holds an edit); another is dropped only when the line already has one as
 * severe for the same model and event. Input is in text order; the first of equals wins.
 */
export function onePerModelPerLine(fs: Finding[]): Finding[] {
  const best = new Map<string, Finding>();
  const key = (f: Finding) => `${f.file}\u0000${f.line}\u0000${f.model ?? f.match}\u0000${f.eventId}\u0000${f.ruleId}`;
  for (const f of fs) {
    if (f.ruleId !== "model-id" && f.ruleId !== "fine-tune-id") continue;
    const cur = best.get(key(f));
    if (!cur || rankOf(f) > rankOf(cur) || (f.fixable && !cur.fixable)) best.set(key(f), f);
  }
  return fs.filter((f) => f.fixable || (f.ruleId !== "model-id" && f.ruleId !== "fine-tune-id") || best.get(key(f)) === f);
}

/** Python requirement files. The fixer reads the pinned openai version in them. */
const REQUIREMENTS_TXT = /^(?:requirements.*|constraints.*)\.txt$/;

/**
 * True for a text file that is read even without includeDocs, though classifyPath calls every .txt file docs:
 * one that a detect rule names (runtime.txt, requirements.txt), or a Python requirements or constraints file.
 * Callers that skip docs files before calling scan or planFixes must keep these.
 */
export function readWithoutDocs(path: string, events: ScanOptions["events"] = defaultEvents): boolean {
  const p = normalizePath(path);
  return REQUIREMENTS_TXT.test(basename(p)) || detectNames(indexFor(events), p);
}

function detectNames(idx: ReturnType<typeof indexFor>, path: string): boolean {
  return idx.detects.some((d) => d.files !== undefined && matchesIgnore(path, d.files));
}

/**
 * Find every line that breaks when a model or endpoint in the dataset shuts down.
 * Pure: no filesystem, no network, no clock. The caller passes files and today's date.
 * Lines and columns are 1-based. Columns count UTF-16 code units (JS string index + 1), the SARIF default.
 */
export function scan(files: VirtualFile[], options: ScanOptions): ScanResult {
  if (!options || typeof options.today !== "string") throw new Error("scan: options.today (YYYY-MM-DD) is required");
  isoToDayNumber(options.today);
  if (options.withinDays !== undefined && !(options.withinDays >= 0)) throw new Error("scan: withinDays must be 0 or more");
  const idx = indexFor(options.events ?? defaultEvents);
  const findings: Finding[] = [];
  const project = new Project(files);
  let filesScanned = 0;
  let filesSkipped = 0;
  for (const f of files) {
    const path = normalizePath(f.path);
    const reason = typeof f.content !== "string" ? "binary" : skipReason(path, f.content, options);
    // A docs file that an event's detect rule names (runtime.txt) is read for that rule only.
    const detectOnly = reason === "docs" && detectNames(idx, path);
    if (reason && !detectOnly) {
      filesSkipped++;
      continue;
    }
    filesScanned++;
    const fa = analyzeFile(f, path, idx, { today: options.today, withinDays: options.withinDays, project, detectOnly });
    if (fa) for (const x of onePerModelPerLine(fa.findings)) findings.push(x);
  }
  findings.sort(compareFindings);
  const byEvent: Record<string, number> = {};
  let earliest: ScanResult["earliest"];
  for (const x of findings) {
    byEvent[x.eventId] = (byEvent[x.eventId] ?? 0) + 1;
    if (x.severity === "breaks" && (!earliest || x.date < earliest.date || (x.date === earliest.date && x.eventId < earliest.eventId))) {
      earliest = { date: x.date, daysLeft: x.daysLeft, eventId: x.eventId, confidence: x.confidence };
    }
  }
  const result: ScanResult = { findings, filesScanned, filesSkipped, byEvent };
  if (earliest) result.earliest = earliest;
  return result;
}
