// Turn a scan result into annotations, a job summary, outputs and a pass/fail answer. Pure functions.
import { formatDate, groupFindings } from "@breakdate/core";
import type { Finding, FindingGroup, ScanResult } from "@breakdate/core";
import { getEvent } from "@breakdate/data";
import type { BreakEvent } from "@breakdate/data";

export type Level = "error" | "warning" | "notice";

/** True when this finding makes fail-within fail: it breaks, and its date is past or inside the window. */
export function isFailing(f: Finding, failWithin?: number): boolean {
  return failWithin !== undefined && f.severity === "breaks" && f.daysLeft <= failWithin;
}

/** True when the finding's date is inside the within window. Past dates always are. */
export function inWithin(f: Finding, within?: number): boolean {
  return within === undefined || f.daysLeft < 0 || f.daysLeft <= within;
}

/**
 * error: a breaking line inside fail-within (the step fails because of it).
 * warning: any other breaking line. notice: everything else (parameter risks, price changes, notes).
 */
export function levelFor(f: Finding, failWithin?: number): Level {
  if (f.severity !== "breaks") return "notice";
  return isFailing(f, failWithin) ? "error" : "warning";
}

export interface Reported {
  /** The scan result with only the findings to report, and earliest and byEvent recounted. */
  result: ScanResult;
  /** Findings left out because their date is after the within window. */
  hidden: number;
}

/**
 * Pick the findings to report from a scan made without a window. `within` hides later dates, but a finding
 * that makes fail-within fail is always kept, so a red run always says why (the CLI's buildReport does the same).
 */
export function selectReported(result: ScanResult, within?: number, failWithin?: number): Reported {
  const findings = result.findings.filter((f) => inWithin(f, within) || isFailing(f, failWithin));
  const byEvent: Record<string, number> = {};
  let earliest: ScanResult["earliest"];
  for (const x of findings) {
    byEvent[x.eventId] = (byEvent[x.eventId] ?? 0) + 1;
    if (x.severity === "breaks" && (!earliest || x.date < earliest.date || (x.date === earliest.date && x.eventId < earliest.eventId))) {
      earliest = { date: x.date, daysLeft: x.daysLeft, eventId: x.eventId };
    }
  }
  const out: ScanResult = { findings, filesScanned: result.filesScanned, filesSkipped: result.filesSkipped, byEvent };
  if (earliest) out.earliest = earliest;
  return { result: out, hidden: result.findings.length - findings.length };
}

/**
 * GitHub shows at most 10 annotations of each kind per step (actions/toolkit problem matcher docs).
 * One error slot is kept for the failure message the step writes when fail-within is hit.
 */
export const ANNOTATION_CAP: Readonly<Record<Level, number>> = { error: 9, warning: 10, notice: 10 };

export interface Annotation {
  level: Level;
  finding: Finding;
  title: string;
  message: string;
}

export interface AnnotationPlan {
  shown: Annotation[];
  /** Count per level, including the ones left out. */
  total: Record<Level, number>;
  leftOut: Record<Level, number>;
}

const LEVEL_ORDER: Record<Level, number> = { error: 0, warning: 1, notice: 2 };

/**
 * Most urgent date first: dates still to come, nearest first, then dates already past, most recent first.
 * Old past dates are often test fixtures or dead code, so they must not push the next break date out of view.
 */
export function compareDates(a: string, aDaysLeft: number, b: string, bDaysLeft: number): number {
  const aPast = aDaysLeft < 0;
  const bPast = bDaysLeft < 0;
  if (aPast !== bPast) return aPast ? 1 : -1;
  if (a === b) return 0;
  return (a < b ? -1 : 1) * (aPast ? -1 : 1);
}

export function byUrgency(a: Finding, b: Finding): number {
  const d = compareDates(a.date, a.daysLeft, b.date, b.daysLeft);
  if (d !== 0) return d;
  if (a.file !== b.file) return a.file < b.file ? -1 : 1;
  if (a.line !== b.line) return a.line - b.line;
  return a.column - b.column;
}

/** "23 days left", "1 day left", "today", "3 days ago". */
export function daysText(daysLeft: number): string {
  if (daysLeft === 0) return "today";
  if (daysLeft === 1) return "1 day left";
  if (daysLeft > 1) return `${daysLeft} days left`;
  return daysLeft === -1 ? "1 day ago" : `${-daysLeft} days ago`;
}

export function annotationTitle(f: Finding): string {
  const when = `${formatDate(f.date)}, ${daysText(f.daysLeft)}`;
  if (f.severity === "breaks") return f.daysLeft < 0 ? `Broke on ${when}` : `Breaks on ${when}`;
  if (f.severity === "changes") return `Needs a change for ${formatDate(f.date)}`;
  return `Note for ${formatDate(f.date)}`;
}

export function annotationMessage(f: Finding): string {
  let m = f.message;
  if (f.fixable) m += " Run npx breakdate fix to apply the safe fix.";
  if (f.docsUrl) m += ` Details: ${f.docsUrl}`;
  return m;
}

/** Pick which findings become annotations: most urgent first, capped per level. */
export function planAnnotations(findings: Finding[], failWithin?: number, cap = ANNOTATION_CAP): AnnotationPlan {
  const total: Record<Level, number> = { error: 0, warning: 0, notice: 0 };
  const shown: Annotation[] = [];
  const sorted = findings
    .map((finding) => ({ finding, level: levelFor(finding, failWithin) }))
    .sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || byUrgency(a.finding, b.finding));
  for (const { finding, level } of sorted) {
    total[level]++;
    if (total[level] <= cap[level]) {
      shown.push({ level, finding, title: annotationTitle(finding), message: annotationMessage(finding) });
    }
  }
  const leftOut: Record<Level, number> = {
    error: Math.max(0, total.error - cap.error),
    warning: Math.max(0, total.warning - cap.warning),
    notice: Math.max(0, total.notice - cap.notice),
  };
  return { shown, total, leftOut };
}

export const MAX_SUMMARY_ROWS = 300;

export interface LeftOutContext {
  /** True when a job summary is written. */
  summary: boolean;
  /** Findings the summary would list, before its row cap. */
  findings: number;
  maxRows?: number;
}

/** One line for the log and summary when some annotations were left out, or null. */
export function leftOutText(plan: AnnotationPlan, ctx: LeftOutContext): string | null {
  const parts: string[] = [];
  for (const level of ["error", "warning", "notice"] as const) {
    if (plan.leftOut[level] > 0) parts.push(`${plan.total[level] - plan.leftOut[level]} of ${plan.total[level]} ${level}s`);
  }
  if (parts.length === 0) return null;
  const maxRows = ctx.maxRows ?? MAX_SUMMARY_ROWS;
  let tail: string;
  if (!ctx.summary) tail = "Run npx breakdate check --all to see every line.";
  else if (ctx.findings <= maxRows) tail = "The job summary lists every line.";
  else tail = `The job summary lists the first ${maxRows} lines. Run npx breakdate check --all to see every line.`;
  return `Annotations show ${parts.join(", ")}. GitHub shows at most 10 of each kind per step. ${tail}`;
}

export interface Outputs {
  "earliest-date": string;
  "days-left": string;
  findings: string;
  breaking: string;
}

/** How many different lines these findings are on. One line can hold two findings. */
export function lineCount(findings: readonly Finding[]): number {
  return new Set(findings.map((f) => `${f.file}:${f.line}`)).size;
}

export function computeOutputs(result: ScanResult): Outputs {
  return {
    "earliest-date": result.earliest?.date ?? "",
    "days-left": result.earliest ? String(result.earliest.daysLeft) : "",
    findings: String(result.findings.length),
    breaking: String(lineCount(result.findings.filter((f) => f.severity === "breaks"))),
  };
}

function minDate(list: Finding[]): Finding {
  return list.reduce((a, b) => (b.date < a.date ? b : a));
}

/**
 * The failure message when a breaking line falls inside fail-within, else null. When some dates are already
 * past, the message still names the next date to come, so old dates do not hide it.
 */
export function failureFor(result: ScanResult, failWithin?: number): string | null {
  if (failWithin === undefined) return null;
  const hits = result.findings.filter((f) => isFailing(f, failWithin));
  if (hits.length === 0) return null;
  const n = lineCount(hits);
  const lines = n === 1 ? "1 line breaks" : `${n} lines break`;
  const head = `${lines} within ${failWithin} days`;
  const fix = " Run npx breakdate fix to fix the safe cases.";
  const upcoming = hits.filter((f) => f.daysLeft >= 0);
  const past = lineCount(hits.filter((f) => f.daysLeft < 0));
  if (upcoming.length === 0) return `${head}, already past since ${formatDate(minDate(hits).date)}.${fix}`;
  const next = minDate(upcoming);
  const when = `${formatDate(next.date)} (${daysText(next.daysLeft)})`;
  if (past === 0) return `${head}, first on ${when}.${fix}`;
  return `${head}: ${upcoming.length} still to come, the next on ${when}, and ${past} already past their date.${fix}`;
}

/** The last line of the job summary: where to get email alerts. `site` is a checked http(s) URL. */
export function alertsTip(site: string): string {
  const url = `${site}/alerts`;
  return `Watch this repo: get an email 30, 7 and 1 day before its first break date. Free for public repos: ${linkCell(url, url)}`;
}

// ---------- job summary ----------

export interface SummaryContext {
  today: string;
  dataAsOf: string;
  filesScanned: number;
  filesSkipped: number;
  /** Of filesSkipped: text files too large to scan. They may hold a breaking line, so the summary says so. */
  tooLarge?: number;
  failWithin?: number;
  within?: number;
  /** Findings left out because their date is after the within window. */
  hidden?: number;
  truncated?: boolean;
  plan: AnnotationPlan;
  /** Path prefix from the repo root to the scanned folder ("" when it is the root). */
  prefix: string;
  /** Builds a link to a file and line, or null when the repo URL is unknown. */
  link?: (repoPath: string, line: number) => string | null;
  /** Most finding rows to list in the summary. */
  maxRows?: number;
  /** Look up an event. Defaults to the bundled dataset. */
  eventFor?: (id: string) => BreakEvent | undefined;
  /** Markdown for the last line (the alerts tip), or undefined for none. */
  tip?: string;
}

/** Escape text for an HTML or Markdown table cell. */
export function cell(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\|/g, "&#124;")
    .replace(/[\r\n]+/g, " ");
}

function linkCell(text: string, url: string): string {
  // Only http(s) links are written, so a bad source URL cannot inject markup.
  if (!/^https?:\/\/[^\s<>"'()]+$/.test(url)) return cell(text);
  return `[${cell(text).replace(/[[\]]/g, "\\$&")}](${url})`;
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

export function joinPath(prefix: string, file: string): string {
  return prefix ? `${prefix}/${file}` : file;
}

export interface DateSection {
  date: string;
  daysLeft: number;
  /** One group per event on this date, from core's groupFindings (event id order, findings in file order). */
  groups: FindingGroup[];
}

/** Findings by date, then event, with the most urgent date first (see compareDates). */
export function dateSections(findings: readonly Finding[]): DateSection[] {
  const sections: DateSection[] = [];
  for (const g of groupFindings(findings)) {
    const last = sections[sections.length - 1];
    if (last && last.date === g.date) last.groups.push(g);
    else sections.push({ date: g.date, daysLeft: g.daysLeft, groups: [g] });
  }
  return sections.sort((a, b) => compareDates(a.date, a.daysLeft, b.date, b.daysLeft));
}

function headline(result: ScanResult): string {
  const breaks = result.findings.filter((f) => f.severity === "breaks");
  if (breaks.length === 0) {
    return result.findings.length > 0 ? `## Breakdate: no breaking lines, ${plural(result.findings.length, "note")}` : "## Breakdate: no breaking lines found";
  }
  const n = lineCount(breaks);
  const lines = n === 1 ? "1 line breaks" : `${n} lines break`;
  const upcoming = breaks.filter((f) => f.daysLeft >= 0);
  const past = lineCount(breaks.filter((f) => f.daysLeft < 0));
  if (upcoming.length === 0) {
    const first = minDate(breaks);
    return `## Breakdate: ${lines}, the first on ${formatDate(first.date)} (${daysText(first.daysLeft)})`;
  }
  const next = minDate(upcoming);
  const when = `${formatDate(next.date)} (${daysText(next.daysLeft)})`;
  return past === 0 ? `## Breakdate: ${lines}, the first on ${when}` : `## Breakdate: ${lines}, the next on ${when}, ${past} already past`;
}

/** Markdown for the job summary. Findings are grouped by date, then by event, most urgent date first. */
export function renderSummary(result: ScanResult, ctx: SummaryContext): string {
  const eventFor = ctx.eventFor ?? getEvent;
  const maxRows = ctx.maxRows ?? MAX_SUMMARY_ROWS;
  const out: string[] = [headline(result), ""];

  let checked = `Checked ${plural(ctx.filesScanned, "file")} on ${formatDate(ctx.today)} (UTC). `;
  if (ctx.filesSkipped > 0) checked += `Skipped ${ctx.filesSkipped} (vendored, build, lockfile, binary, large, ignored or docs). `;
  if (ctx.tooLarge) checked += `${plural(ctx.tooLarge, "text file")} over 1 MB ${ctx.tooLarge === 1 ? "was" : "were"} not scanned: \`npx breakdate check\` names ${ctx.tooLarge === 1 ? "it" : "them"}. `;
  checked += `Break dates come from the Breakdate dataset as of ${formatDate(ctx.dataAsOf)}.`;
  if (ctx.within !== undefined) {
    const failToo = ctx.failWithin !== undefined && ctx.failWithin > ctx.within;
    checked += ` Only dates within ${plural(ctx.within, "day")} are listed, plus any already past${failToo ? " and any that make this check fail" : ""}.`;
    const hidden = ctx.hidden ?? 0;
    if (hidden > 0) checked += ` ${plural(hidden, "later line")} ${hidden === 1 ? "is" : "are"} not listed.`;
  }
  out.push(checked);
  if (ctx.failWithin !== undefined) {
    const fail = failureFor(result, ctx.failWithin);
    out.push("");
    out.push(
      fail
        ? `**This check failed:** ${cell(fail)}`
        : `This check fails when a line breaks within ${plural(ctx.failWithin, "day")}. Nothing does yet.`,
    );
  }
  if (ctx.truncated) {
    out.push("");
    out.push("**Partial scan.** The repository is larger than the action reads in one run, so some files were not checked. Run `npx breakdate check` locally for the rest.");
  }

  if (result.findings.length > 0) {
    let rows = 0;
    let rowsLeftOut = 0;
    for (const section of dateSections(result.findings)) {
      out.push("");
      out.push(`### ${formatDate(section.date)}: ${daysText(section.daysLeft)}`);
      out.push("");
      out.push("| What happens | Lines | Source |");
      out.push("| --- | ---: | --- |");
      for (const g of section.groups) {
        const e = eventFor(g.eventId);
        const title = e?.title ?? g.eventId;
        const sources = (e?.sources ?? []).map((s) => linkCell(s.title, s.url));
        const tracker = (e?.confidence ?? g.confidence) === "tracker" ? " (reported, check vendor)" : "";
        const nOther = g.total - g.breaking;
        const counts = [g.breaking ? `${g.breaking} breaking` : "", nOther ? `${nOther} other` : ""].filter(Boolean).join(", ");
        out.push(`| ${cell(title)}${tracker} | ${counts} | ${sources.join("<br>") || "none listed"} |`);
      }

      const all = section.groups.flatMap((g) => g.findings);
      all.sort((a, b) => (a.file !== b.file ? (a.file < b.file ? -1 : 1) : a.line - b.line || a.column - b.column));
      const listed = all.slice(0, Math.max(0, maxRows - rows));
      rowsLeftOut += all.length - listed.length;
      rows += listed.length;
      if (listed.length === 0) continue;
      out.push("");
      out.push(`<details><summary>${plural(all.length, "line")} on ${formatDate(section.date)}</summary>`);
      out.push("");
      out.push("| File | Found | Kind | What to do | Fix |");
      out.push("| --- | --- | --- | --- | --- |");
      for (const f of listed) {
        const repoPath = joinPath(ctx.prefix, f.file);
        const label = `${repoPath}:${f.line}`;
        const url = ctx.link?.(repoPath, f.line) ?? null;
        const where = url ? linkCell(label, url) : cell(label);
        const kind = f.severity === "breaks" ? "breaks" : f.severity === "changes" ? "needs change" : f.check ? "check yourself" : "note";
        const fix = f.fixable ? "safe fix" : f.severity !== "info" ? "by hand" : f.check ? "look first" : "none needed";
        out.push(`| ${where} | <code>${cell(f.match)}</code> | ${kind} | ${cell(f.message)} | ${fix} |`);
      }
      out.push("");
      out.push("</details>");
    }

    if (rowsLeftOut > 0) {
      out.push("");
      out.push(`${plural(rowsLeftOut, "more line")} not listed here. Run \`npx breakdate check --all\` to see them all.`);
    }
    const note = leftOutText(ctx.plan, { summary: true, findings: result.findings.length, maxRows });
    if (note) {
      out.push("");
      out.push(note);
    }

    out.push("");
    out.push("### Fix it first");
    out.push("");
    out.push(
      "On your machine, run `npx breakdate fix` to see the diff for the safe cases, then `npx breakdate fix --write` to apply it. " +
        "Anything Breakdate cannot change safely is printed as a manual step. Then run `npx breakdate check` again and run your tests.",
    );
  }

  if (ctx.tip) {
    out.push("");
    out.push(ctx.tip);
  }
  out.push("");
  return out.join("\n") + "\n";
}

/** Plain-text lines for the step log, grouped by date (most urgent first), then event. */
export function logLines(result: ScanResult, prefix: string, eventFor: (id: string) => BreakEvent | undefined = getEvent): string[] {
  const lines: string[] = [];
  for (const section of dateSections(result.findings)) {
    lines.push(`${formatDate(section.date)} (${daysText(section.daysLeft)})`);
    for (const g of section.groups) {
      const title = eventFor(g.eventId)?.title ?? g.eventId;
      for (const f of g.findings) {
        const tag = f.severity === "breaks" ? "breaks" : f.severity === "changes" ? "change" : "note";
        lines.push(`  ${joinPath(prefix, f.file)}:${f.line}:${f.column}  ${tag}  ${f.match}  ${title}`);
      }
    }
  }
  return lines;
}
