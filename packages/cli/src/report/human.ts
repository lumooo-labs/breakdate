// Readable text report for a terminal.
//
// By default it is a summary that fits on one screen: the total line first, then a short list of dates already past
// when code outside tests still uses them (it fails today), the next 3 break dates (at most 5 lines each, code and
// config before tests), changes due in the next 90 days, one line counting what is hidden, and a hint. Past dates that
// only tests name come after the changes. --all prints every finding grouped by date, with the total at the end.
import { classifyPath } from "@breakdate/core";
import { getEvent } from "@breakdate/data";
import type { Colors } from "../color.js";
import { confidenceLabel, daysLeftText, formatDate, pad, plural, providerName, relativeDays, titleNamesProvider } from "../util.js";
import { byContextThenPlace, countLines, lineKey } from "./lines.js";
import type { CheckReport, DateGroup, ReportFinding } from "./model.js";

/** Dates listed by default. */
export const SHOW_DATES = 3;
/** Lines listed per date by default. */
export const SHOW_LINES = 5;
/** Past dates listed by default, one line each. */
export const SHOW_PAST = 3;
/** Lines to check by hand listed by default. */
export const SHOW_CHECKS = 5;
/** Changes due within this many days are listed by default. */
export const CHANGES_WINDOW = 90;

function location(f: ReportFinding): string {
  return `${f.displayFile}:${f.line}:${f.column}`;
}

function severityWord(f: ReportFinding, c: Colors): string {
  if (f.severity === "breaks") return c.red(pad("breaks", 7));
  if (f.severity === "changes") return c.yellow(pad("changes", 7));
  if (f.check) return c.yellow(pad("check", 7));
  return c.dim(pad("note", 7));
}

function fixWord(f: ReportFinding, c: Colors): string {
  if (f.severity === "info") return c.dim(pad("", 7));
  return f.fixable ? c.green(pad("fixable", 7)) : c.yellow(pad("manual", 7));
}

function headingColor(text: string, daysLeft: number, c: Colors): string {
  return daysLeft >= 0 && daysLeft <= 30 ? c.bold(c.red(text)) : c.bold(text);
}

function groupHeading(date: string, daysLeft: number, c: Colors): string {
  const when = daysLeft < 0 ? `already past, ${daysLeftText(daysLeft)}` : daysLeftText(daysLeft);
  const text = `${formatDate(date)}, ${when}`;
  return daysLeft <= 30 ? c.bold(c.red(text)) : c.bold(text);
}

/** "1 line breaks", "2 lines break" */
export function linesBreak(n: number): string {
  return `${plural(n, "line")} ${n === 1 ? "breaks" : "break"}`;
}

/** "1 line needs a change", "2 lines need a change" */
export function linesNeedChange(n: number): string {
  return `${plural(n, "line")} ${n === 1 ? "needs" : "need"} a change`;
}

/** "1 line costs more", "2 lines cost more" */
export function linesCostMore(n: number): string {
  return `${plural(n, "line")} ${n === 1 ? "costs" : "cost"} more`;
}

/** A "changes" finding from a price change or a free tier cut: the code keeps working, the bill changes. */
export function isPriceFinding(f: ReportFinding): boolean {
  const kind = getEvent(f.eventId)?.kind;
  return kind === "price-change" || kind === "free-tier-cut";
}

/** A test line that names a retiring model but makes no live call. Core reports it as info. */
function isTestNote(f: ReportFinding): boolean {
  return f.severity === "info" && f.context === "test";
}

/** A line that names a retiring model with no call in sight: a person has to look. Not counted as a break. */
function isCheckNote(f: ReportFinding): boolean {
  return f.check === true && !isTestNote(f);
}

/** "1 line to check yourself", "2 lines to check yourself" */
export function linesToCheck(n: number): string {
  return `${plural(n, "line")} to check yourself`;
}

/** Counts for the total line: lines that break, cost more or need a change, lines to check, notes, and test lines. */
export function countParts(findings: readonly ReportFinding[]): string[] {
  const breaks = countLines(findings.filter((f) => f.severity === "breaks"));
  const changes = findings.filter((f) => f.severity === "changes");
  const price = countLines(changes.filter(isPriceFinding));
  const other = countLines(changes.filter((f) => !isPriceFinding(f)));
  const checks = countLines(findings.filter(isCheckNote));
  const notes = findings.filter((f) => f.severity === "info" && !isTestNote(f) && !isCheckNote(f)).length;
  const tests = countLines(findings.filter(isTestNote));
  const parts: string[] = [];
  if (breaks) parts.push(linesBreak(breaks));
  if (price) parts.push(linesCostMore(price));
  if (other) parts.push(linesNeedChange(other));
  if (checks) parts.push(linesToCheck(checks));
  if (notes) parts.push(plural(notes, "note"));
  if (tests) parts.push(`${plural(tests, "test line")} not counted as breaks`);
  return parts;
}

/**
 * "Next break: 14 Jan 2027 (in 23 days)." A tracker date adds "reported, check vendor" and the next official
 * date. Then how many breaking lines are already past their date.
 */
export function datesSentence(r: CheckReport): string {
  const s = r.summary;
  const parts: string[] = [];
  if (s.next) {
    const tracker = s.next.confidence === "tracker";
    parts.push(`Next break: ${formatDate(s.next.date)} (${relativeDays(s.next.daysLeft)}${tracker ? `, ${confidenceLabel("tracker")}` : ""}).`);
    if (tracker && s.nextOfficial) parts.push(`Next official date: ${formatDate(s.nextOfficial.date)} (${relativeDays(s.nextOfficial.daysLeft)}).`);
  }
  if (s.pastBreakLines && s.earliest) {
    parts.push(`${linesBreak(s.pastBreakLines)} on dates already past (oldest: ${formatDate(s.earliest.date)}).`);
  }
  return parts.join(" ");
}

/** The one-line total. */
export function totalLine(r: CheckReport): string {
  const s = r.summary;
  const scanned = `Scanned ${plural(r.filesScanned, "file")}, skipped ${r.filesSkipped.toLocaleString("en-US")}.`;
  if (s.total === 0) {
    const window = r.options.withinDays !== undefined ? ` due within ${plural(r.options.withinDays, "day")}` : "";
    const later = s.hiddenByWithin ? ` ${plural(s.hiddenByWithin, "more finding")} fall after that.` : "";
    return `No breaking lines found${window}.${later} ${scanned}`;
  }
  let line = `${plural(s.total, "finding")} in ${plural(s.files, "file")}: ${countParts(r.findings).join(", ")}.`;
  const dates = datesSentence(r);
  if (dates) line += ` ${dates}`;
  if (s.fixableLines) line += ` ${plural(s.fixableLines, "line")} fixable with npx breakdate fix.`;
  if (s.hiddenByWithin) line += ` ${plural(s.hiddenByWithin, "more finding")} after the --within window.`;
  return `${line} ${scanned}`;
}

export function failLine(r: CheckReport): string | undefined {
  if (!r.fail?.failed) return undefined;
  return `--fail-within ${r.fail.days}d: ${plural(r.fail.lines, "breaking line")} ${r.fail.lines === 1 ? "is" : "are"} due within ${plural(r.fail.days, "day")} or already past. Exit code 1.`;
}

const REASON_TEXT: Record<string, string> = {
  "too-large": "over 1 MB of text",
  "not-utf8": "not UTF-8",
  unreadable: "could not be read",
};

/** Data formats that hold recorded traffic and fixtures, never code. */
const DATA_FILE = /\.(?:ya?ml|json|jsonl|ndjson|json5|har|snap|txt|csv|tsv|xml|html|sse)$/i;

/** A file over the size limit that is recorded test data (a cassette, a fixture): there is nothing in it to fix. */
function largeTestData(r: CheckReport, x: { file: string; reason: string }): boolean {
  if (x.reason !== "too-large" || !DATA_FILE.test(x.file)) return false;
  const inRoot = r.root !== "." && x.file.startsWith(`${r.root}/`) ? x.file.slice(r.root.length + 1) : x.file;
  return classifyPath(inRoot) === "test";
}

/**
 * "Not scanned, check by hand: big.py (over 1 MB of text)." Up to `max` files are named. Large recorded test data is
 * only counted: it asks for no work.
 */
export function notScannedLine(r: CheckReport, max = 10): string | undefined {
  if (r.notScanned.length === 0) return undefined;
  const byHand = r.notScanned.filter((x) => !largeTestData(r, x));
  const data = r.notScanned.length - byHand.length;
  const dataText = `${plural(data, "large test data file")} (recordings or fixtures).`;
  if (byHand.length === 0) return `Not scanned: ${dataText}`;
  const total = r.skippedBy.tooLarge + r.skippedBy.notUtf8 + r.skippedBy.unreadable - data;
  const named = byHand.slice(0, max).map((x) => `${x.file} (${REASON_TEXT[x.reason] ?? x.reason})`);
  const more = Math.max(0, total - named.length);
  const line = `Not scanned, check by hand: ${named.join(", ")}${more ? `, and ${more.toLocaleString("en-US")} more` : ""}.`;
  return data ? `${line} Also not scanned: ${dataText}` : line;
}

export function truncatedLine(r: CheckReport): string | undefined {
  if (!r.truncated) return undefined;
  return `Partial scan: Breakdate stops reading after 100,000 files or 256 MB, and ${plural(r.skippedBy.overLimit, "file")} were not read. Check a subfolder, or skip folders with --ignore.`;
}

/** "(official)" when the title already names the provider, else "(OpenAI, official)". */
export function eventTag(title: string, provider: string, confidence: "official" | "tracker"): { provider?: string; label: string } {
  const label = confidenceLabel(confidence);
  return titleNamesProvider(title, provider) ? { label } : { provider: providerName(provider), label };
}

export const ALL_HINT = "Run with --all to see every line.";

function versionLine(r: CheckReport): string {
  return `Breakdate ${r.tool.version}. Data as of ${formatDate(r.tool.dataAsOf)}. Today is ${formatDate(r.today)}.`;
}

/** "a", "a and b", "a, b and 3 more" */
function namesList(names: string[], max = 2): string {
  if (names.length <= max) return names.join(" and ");
  return `${names.slice(0, max).join(", ")} and ${names.length - max} more`;
}

/** One finding per line, best first: code, config and notebooks before tests. With the count of other findings on that line. */
function linesOf(findings: readonly ReportFinding[]): { f: ReportFinding; extra: number }[] {
  const sorted = [...findings].sort((a, b) => byContextThenPlace(a, b) || a.column - b.column);
  const byKey = new Map<string, { f: ReportFinding; extra: number }>();
  for (const f of sorted) {
    const k = lineKey(f);
    const row = byKey.get(k);
    if (row) row.extra++;
    else byKey.set(k, { f, extra: 0 });
  }
  return [...byKey.values()];
}

function breaksIn(g: DateGroup): ReportFinding[] {
  return g.events.flatMap((ev) => ev.findings.filter((f) => f.severity === "breaks"));
}

function sourcesLine(g: DateGroup): string | undefined {
  const urls = [...new Set(g.events.filter((ev) => ev.findings.some((f) => f.severity === "breaks") && ev.sourceUrl).map((ev) => ev.sourceUrl!))];
  if (urls.length === 0) return undefined;
  const shown = urls.slice(0, 2);
  const more = urls.length - shown.length;
  return `${urls.length === 1 ? "Source" : "Sources"}: ${shown.join(", ")}${more ? `, and ${more} more` : ""}`;
}

/** The default report: what a busy developer needs on the first screen. */
function renderSummary(r: CheckReport, c: Colors): string {
  const out: string[] = [];
  out.push(r.summary.total === 0 ? c.green(totalLine(r)) : totalLine(r));
  const fail = failLine(r);
  if (fail) out.push(c.red(fail));
  const partial = truncatedLine(r);
  if (partial) out.push(c.yellow(partial));
  // Three names are enough on the first screen; --all names up to 10.
  const skipped = notScannedLine(r, 3);
  if (r.summary.total === 0) {
    if (skipped) out.push(c.yellow(skipped));
    out.push(c.dim(versionLine(r)));
    return out.join("\n") + "\n";
  }
  out.push("");

  // b. Already past: never hidden completely, because these lines are broken code or dead code. Newest first, dates
  // that code outside tests uses before the rest. That code fails today, which is more urgent than any date ahead, so
  // the block then comes first.
  const inCode = (g: DateGroup) => breaksIn(g).some((f) => f.context !== "test");
  const allPast = r.groups.filter((g) => g.daysLeft < 0 && breaksIn(g).length > 0).reverse();
  const past = [...allPast.filter(inCode), ...allPast.filter((g) => !inCode(g))];
  const pastFirst = past.length > 0 && inCode(past[0]!);
  const pastBlock: string[] = [];
  const shownPast = past.slice(0, SHOW_PAST);
  if (shownPast.length) {
    pastBlock.push(c.bold("Already past (code that still calls these fails today):"));
    for (const g of shownPast) {
      const evs = g.events
        .map((ev) => ({ ev, lines: countLines(ev.findings.filter((f) => f.severity === "breaks")) }))
        .filter((x) => x.lines > 0)
        .sort((a, b) => b.lines - a.lines);
      const lines = linesOf(breaksIn(g));
      const title = evs[0]!.ev.title + (evs.length > 1 ? ` and ${evs.length - 1} more` : "");
      const first = lines[0]!.f;
      pastBlock.push(`  ${formatDate(g.date)}, ${daysLeftText(g.daysLeft)}: ${title}, ${plural(lines.length, "line")}, like ${c.cyan(`${first.displayFile}:${first.line}`)}`);
    }
    pastBlock.push("");
  }
  if (pastFirst) out.push(...pastBlock);

  // c. Upcoming breaks: the next SHOW_DATES dates with a breaking line, soonest first.
  const upcoming = r.groups.filter((g) => g.daysLeft >= 0 && g.events.some((ev) => ev.findings.some((f) => f.severity === "breaks")));
  const shownDates = upcoming.slice(0, SHOW_DATES);
  if (upcoming.length === 0) out.push("Nothing breaks from today on.", "");
  const rows = shownDates.map((g) => linesOf(breaksIn(g)));
  const width = Math.min(48, Math.max(0, ...rows.flatMap((rs) => rs.slice(0, SHOW_LINES).map((x) => location(x.f).length))));
  shownDates.forEach((g, i) => {
    const lines = rows[i]!;
    const tracker = breaksIn(g).every((f) => f.confidence === "tracker");
    out.push(headingColor(`${formatDate(g.date)}, ${daysLeftText(g.daysLeft)}: ${linesBreak(lines.length)}${tracker ? ` (${confidenceLabel("tracker")})` : ""}`, g.daysLeft, c));
    for (const { f, extra } of lines.slice(0, SHOW_LINES)) {
      const more = extra ? c.dim(` (and ${extra} more on this line)`) : "";
      out.push(`  ${c.cyan(pad(location(f), width))}  ${fixWord(f, c)}  ${f.message}${more}`);
    }
    if (lines.length > SHOW_LINES) out.push(`  and ${(lines.length - SHOW_LINES).toLocaleString("en-US")} more`);
    const src = sourcesLine(g);
    if (src) out.push(`  ${c.dim(src)}`);
    out.push("");
  });

  // d. Changes due in the next CHANGES_WINDOW days: one line per date, with counts.
  const changeGroups = r.groups.filter((g) => g.daysLeft >= 0 && g.daysLeft <= CHANGES_WINDOW && g.events.some((ev) => ev.findings.some((f) => f.severity === "changes")));
  if (changeGroups.length) {
    out.push(c.bold(`Changes in the next ${CHANGES_WINDOW} days:`));
    for (const g of changeGroups) {
      const evs = g.events.filter((ev) => ev.findings.some((f) => f.severity === "changes"));
      const parts = countParts(evs.flatMap((ev) => ev.findings.filter((f) => f.severity === "changes")));
      out.push(`  ${formatDate(g.date)}, ${daysLeftText(g.daysLeft)}: ${parts.join(", ")} (${namesList(evs.map((ev) => ev.title))})`);
    }
    out.push("");
  }

  // Past dates that only tests name: old model IDs in test data are not urgent.
  if (!pastFirst) out.push(...pastBlock);

  // Lines that name a retiring model where no call is in sight: a short list, never counted as breaks.
  const checks = linesOf(r.findings.filter(isCheckNote));
  if (checks.length) {
    out.push(c.bold(`Check these yourself (${plural(checks.length, "line")}). Breakdate cannot see a call that uses these names, so they are not counted as breaks:`));
    for (const { f } of checks.slice(0, SHOW_CHECKS)) out.push(`  ${c.cyan(location(f))}  ${f.match}, ${f.daysLeft < 0 ? "ended" : "ends"} ${formatDate(f.date)}`);
    if (checks.length > SHOW_CHECKS) out.push(`  and ${(checks.length - SHOW_CHECKS).toLocaleString("en-US")} more`);
    out.push("");
  }

  // e. One line counting what is hidden.
  const hidden: string[] = [];
  const notes = r.findings.filter((f) => f.severity === "info" && !isTestNote(f) && !isCheckNote(f)).length;
  if (notes) hidden.push(plural(notes, "note"));
  const tests = countLines(r.findings.filter(isTestNote));
  if (tests) hidden.push(`${plural(tests, "test line")} that ${tests === 1 ? "names" : "name"} retiring models but ${tests === 1 ? "makes" : "make"} no live call (not counted as breaks)`);
  const morePast = past.slice(SHOW_PAST);
  if (morePast.length) hidden.push(`${plural(morePast.length, "more past date")} (${plural(countLines(morePast.flatMap(breaksIn)), "line")})`);
  const later = upcoming.slice(SHOW_DATES);
  if (later.length) hidden.push(`${plural(later.length, "later date")} (${plural(countLines(later.flatMap(breaksIn)), "line")})`);
  const shownChange = new Set(changeGroups);
  const otherChanges = countLines(r.groups.filter((g) => !shownChange.has(g)).flatMap((g) => g.events.flatMap((ev) => ev.findings.filter((f) => f.severity === "changes"))));
  if (otherChanges) hidden.push(`${plural(otherChanges, "line")} with changes outside the next ${CHANGES_WINDOW} days`);
  if (hidden.length) out.push(c.dim(`Not shown: ${hidden.join(", ")}.`));
  if (skipped) out.push(c.yellow(skipped));

  // f. The hint, then the version and data date.
  out.push(ALL_HINT);
  out.push(c.dim(versionLine(r)));
  return out.join("\n") + "\n";
}

/** Every finding grouped by date, oldest first, with the total at the end. */
function renderAll(r: CheckReport, c: Colors): string {
  const out: string[] = [];
  const width = Math.min(48, Math.max(0, ...r.findings.map((f) => location(f).length)));
  out.push(c.dim(versionLine(r)));
  out.push("");
  for (const g of r.groups) {
    out.push(groupHeading(g.date, g.daysLeft, c));
    for (const ev of g.events) {
      const tag = eventTag(ev.title, ev.provider, ev.confidence);
      const conf = ev.confidence === "official" ? c.dim(tag.label) : c.yellow(tag.label);
      out.push(`  ${c.bold(ev.title)} ${c.dim("(")}${tag.provider ? c.dim(tag.provider + ", ") : ""}${conf}${c.dim(")")}`);
      const docs = new Set<string>();
      for (const f of ev.findings) {
        out.push(`    ${c.cyan(pad(location(f), width))}  ${severityWord(f, c)}  ${fixWord(f, c)}  ${f.message}`);
        if (f.docsUrl && f.docsUrl !== ev.sourceUrl) docs.add(f.docsUrl);
      }
      if (ev.sourceUrl) out.push(`    ${c.dim(`Source: ${ev.sourceUrl}`)}`);
      for (const d of docs) out.push(`    ${c.dim(`Docs: ${d}`)}`);
    }
    out.push("");
  }
  out.push(r.summary.total === 0 ? c.green(totalLine(r)) : totalLine(r));
  const fail = failLine(r);
  if (fail) out.push(c.red(fail));
  const skipped = notScannedLine(r);
  if (skipped) out.push(c.yellow(skipped));
  const partial = truncatedLine(r);
  if (partial) out.push(c.yellow(partial));
  return out.join("\n") + "\n";
}

export function renderHuman(r: CheckReport, c: Colors, opts: { quiet?: boolean; all?: boolean } = {}): string {
  if (opts.quiet) {
    const out = [r.summary.total === 0 ? c.green(totalLine(r)) : totalLine(r)];
    const fail = failLine(r);
    if (fail) out.push(c.red(fail));
    const partial = truncatedLine(r);
    if (partial) out.push(c.yellow(partial));
    return out.join("\n") + "\n";
  }
  return opts.all ? renderAll(r, c) : renderSummary(r, c);
}
