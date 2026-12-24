// The check report as data. Every output format (text, JSON, SARIF, Markdown) renders this one model,
// so they always agree on what was found.
import type { Finding, ScanResult } from "@breakdate/core";
import type { SkipReason } from "../files.js";
import { DATA_AS_OF, getEvent, type BreakEvent } from "@breakdate/data";
import { VERSION } from "../version.js";
import { countLines } from "./lines.js";

export interface ReportFinding extends Finding {
  /** Path relative to the working directory, POSIX style. */
  displayFile: string;
  /** 1-based column just after the match, on the same line. */
  endColumn: number;
  /** First source of the event, if the event is in the dataset. */
  sourceUrl?: string;
  sourceTitle?: string;
  /** True when this finding makes --fail-within fail. */
  failing: boolean;
}

export interface ReportEvent {
  event: BreakEvent | undefined;
  id: string;
  title: string;
  provider: string;
  date: string;
  daysLeft: number;
  confidence: "official" | "tracker";
  sourceUrl?: string;
  sourceTitle?: string;
  findings: ReportFinding[];
}

export interface DateGroup {
  date: string;
  daysLeft: number;
  events: ReportEvent[];
}

export interface DatePoint {
  date: string;
  daysLeft: number;
  eventId: string;
}

/** A break date with how many lines break on it, and how sure the date is. */
export interface NextPoint extends DatePoint {
  /** Distinct file:line pairs with a breaking finding on this date. */
  lines: number;
  /** "official" when any breaking finding on this date comes from the vendor's own page, else "tracker". */
  confidence: "official" | "tracker";
}

/** Why files were not scanned, by reason. "other" is files the scanner skipped: minified, binary types, virtualenvs. */
export interface SkippedBy {
  ignored: number;
  docs: number;
  binary: number;
  tooLarge: number;
  notUtf8: number;
  unreadable: number;
  overLimit: number;
  other: number;
}

export interface CheckReport {
  tool: { name: "breakdate"; version: string; dataAsOf: string };
  today: string;
  /** Scan root relative to the working directory ("." for the working directory). */
  root: string;
  /** Absolute scan root. Not part of the JSON output. */
  rootDir: string;
  options: { withinDays?: number; failWithinDays?: number; includeDocs: boolean; ignore: string[] };
  filesScanned: number;
  filesSkipped: number;
  skippedBy: SkippedBy;
  /** Files that may hold code but were not scanned (too large, unreadable), with paths for display. */
  notScanned: { file: string; reason: SkipReason }[];
  /** True when the file caps stopped the read early, so the scan is partial. */
  truncated: boolean;
  findings: ReportFinding[];
  groups: DateGroup[];
  summary: {
    total: number;
    breaks: number;
    changes: number;
    info: number;
    fixable: number;
    files: number;
    /** Oldest date among breaking findings. Often already past. */
    earliest?: DatePoint;
    /** The next date a line breaks: the earliest breaking finding due today or later. The date to act on. */
    next?: NextPoint;
    /** The earliest breaking date due today or later that comes from a vendor's own page. Same as next when next is official. */
    nextOfficial?: NextPoint;
    /** Breaking findings whose date is already past. */
    pastBreaks: number;
    /** Distinct file:line pairs with a breaking finding. What "N lines break" counts. */
    breakLines: number;
    /** Distinct file:line pairs with a breaking finding whose date is already past. */
    pastBreakLines: number;
    /** Distinct file:line pairs with a "changes" finding. */
    changeLines: number;
    /** Distinct file:line pairs with a breaking finding that fix can change. "fixable" counts findings, parameters included. */
    fixableLines: number;
    /** Findings left out because they fall after the --within window. */
    hiddenByWithin: number;
  };
  /** count: breaking findings inside the --fail-within window. lines: the distinct file:line pairs they sit on. */
  fail?: { days: number; count: number; lines: number; failed: boolean };
}

export interface BuildOptions {
  today: string;
  root: string;
  rootDir: string;
  prefix: string;
  withinDays?: number;
  failWithinDays?: number;
  includeDocs: boolean;
  ignore: string[];
  filesSkippedBeforeScan: number;
  /** Collector skip counts by reason. */
  skippedBy?: Partial<Record<SkipReason, number>>;
  /** Collector's named skips, paths relative to the scan root. */
  notScanned?: { path: string; reason: SkipReason }[];
  truncated?: boolean;
}

function inWithin(f: Finding, within: number | undefined): boolean {
  return within === undefined || f.daysLeft < 0 || f.daysLeft <= within;
}

export function isFailing(f: Finding, failWithin: number | undefined): boolean {
  return failWithin !== undefined && f.severity === "breaks" && f.daysLeft <= failWithin;
}

function compare(a: ReportFinding, b: ReportFinding): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  if (a.eventId !== b.eventId) return a.eventId < b.eventId ? -1 : 1;
  if (a.displayFile !== b.displayFile) return a.displayFile < b.displayFile ? -1 : 1;
  if (a.line !== b.line) return a.line - b.line;
  if (a.column !== b.column) return a.column - b.column;
  return a.ruleId < b.ruleId ? -1 : a.ruleId > b.ruleId ? 1 : 0;
}

/** The earliest date among these breaking findings, with its line count and confidence. Official events win a tie. */
function nextPoint(breaking: readonly ReportFinding[]): NextPoint | undefined {
  let date: string | undefined;
  for (const f of breaking) if (date === undefined || f.date < date) date = f.date;
  if (date === undefined) return undefined;
  const on = breaking.filter((f) => f.date === date);
  const pick = on.find((f) => f.confidence === "official") ?? on[0]!;
  return { date, daysLeft: pick.daysLeft, eventId: pick.eventId, lines: countLines(on), confidence: pick.confidence };
}

/**
 * Build the report from a scan made without a window. --within hides later findings, but anything that
 * makes --fail-within fail is always shown, so a red CI run always says why.
 */
export function buildReport(result: ScanResult, o: BuildOptions): CheckReport {
  const all: ReportFinding[] = result.findings.map((f) => {
    const e = getEvent(f.eventId);
    const src = e?.sources[0];
    const rf: ReportFinding = {
      ...f,
      displayFile: o.prefix + f.file,
      endColumn: f.column + Math.max(1, f.match.length),
      failing: isFailing(f, o.failWithinDays),
    };
    if (src) {
      rf.sourceUrl = src.url;
      rf.sourceTitle = src.title;
    }
    return rf;
  });
  const shown = all.filter((f) => inWithin(f, o.withinDays) || f.failing).sort(compare);
  const groups: DateGroup[] = [];
  for (const f of shown) {
    let g = groups[groups.length - 1];
    if (!g || g.date !== f.date) {
      g = { date: f.date, daysLeft: f.daysLeft, events: [] };
      groups.push(g);
    }
    let ev = g.events.find((x) => x.id === f.eventId);
    if (!ev) {
      const e = getEvent(f.eventId);
      ev = {
        event: e,
        id: f.eventId,
        title: e?.title ?? f.eventId,
        provider: e?.provider ?? "unknown",
        date: f.date,
        daysLeft: f.daysLeft,
        confidence: f.confidence,
        findings: [],
      };
      if (f.sourceUrl) ev.sourceUrl = f.sourceUrl;
      if (f.sourceTitle) ev.sourceTitle = f.sourceTitle;
      g.events.push(ev);
    }
    ev.findings.push(f);
  }
  let earliest: DatePoint | undefined;
  for (const f of shown) {
    if (f.severity !== "breaks") continue;
    if (!earliest || f.date < earliest.date) earliest = { date: f.date, daysLeft: f.daysLeft, eventId: f.eventId };
  }
  const breaking = shown.filter((f) => f.severity === "breaks");
  const ahead = breaking.filter((f) => f.daysLeft >= 0);
  const next = nextPoint(ahead);
  const nextOfficial = nextPoint(ahead.filter((f) => f.confidence === "official"));
  const sb = o.skippedBy ?? {};
  const skippedBy: SkippedBy = {
    ignored: sb.ignored ?? 0,
    docs: sb.docs ?? 0,
    binary: sb.binary ?? 0,
    tooLarge: sb["too-large"] ?? 0,
    notUtf8: sb["not-utf8"] ?? 0,
    unreadable: sb.unreadable ?? 0,
    overLimit: sb["over-limit"] ?? 0,
    other: result.filesSkipped,
  };
  const report: CheckReport = {
    tool: { name: "breakdate", version: VERSION, dataAsOf: DATA_AS_OF },
    today: o.today,
    root: o.root,
    rootDir: o.rootDir,
    options: { includeDocs: o.includeDocs, ignore: o.ignore },
    filesScanned: result.filesScanned,
    filesSkipped: result.filesSkipped + o.filesSkippedBeforeScan,
    skippedBy,
    notScanned: (o.notScanned ?? []).map((x) => ({ file: o.prefix + x.path, reason: x.reason })),
    truncated: o.truncated ?? false,
    findings: shown,
    groups,
    summary: {
      total: shown.length,
      breaks: shown.filter((f) => f.severity === "breaks").length,
      changes: shown.filter((f) => f.severity === "changes").length,
      info: shown.filter((f) => f.severity === "info").length,
      fixable: shown.filter((f) => f.fixable).length,
      files: new Set(shown.map((f) => f.displayFile)).size,
      pastBreaks: breaking.filter((f) => f.daysLeft < 0).length,
      breakLines: countLines(breaking),
      pastBreakLines: countLines(breaking.filter((f) => f.daysLeft < 0)),
      changeLines: countLines(shown.filter((f) => f.severity === "changes")),
      fixableLines: countLines(breaking.filter((f) => f.fixable)),
      hiddenByWithin: all.length - shown.length,
    },
  };
  if (next) report.summary.next = next;
  if (nextOfficial) report.summary.nextOfficial = nextOfficial;
  if (earliest) report.summary.earliest = earliest;
  if (o.withinDays !== undefined) report.options.withinDays = o.withinDays;
  if (o.failWithinDays !== undefined) {
    report.options.failWithinDays = o.failWithinDays;
    const failing = all.filter((f) => f.failing);
    report.fail = { days: o.failWithinDays, count: failing.length, lines: countLines(failing), failed: failing.length > 0 };
  }
  return report;
}
