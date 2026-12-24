// Markdown for pull request comments and GitHub job summaries.
//
// Order: the summary first (the same counts as the text report, by distinct line), then dates still to come
// (the ones a pull request comment is for), oldest first. Then dates
// already past, newest first. When everything does not fit under GitHub's comment limit, the past dates
// collapse into one summary row per event, so old model IDs in tests or token tables never push the next
// break date out of the comment.
import { confidenceLabel, daysLeftText, formatDate, plural, providerName } from "../util.js";
import { countParts, datesSentence, notScannedLine, truncatedLine } from "./human.js";
import { countLines } from "./lines.js";
import type { CheckReport, DateGroup, ReportEvent, ReportFinding } from "./model.js";

/** GitHub comments are capped at 65,536 characters. Stay well under. */
export const MARKDOWN_MAX_CHARS = 60_000;
/** Share of the space kept for the past-dates summary when space is short. */
const PAST_SHARE = 0.3;

/** Escape text for a Markdown table cell. */
export function mdText(s: string): string {
  return s
    .replace(/\r?\n/g, " ")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/([\\`*_[\]|#~])/g, "\\$1");
}

/** Inline code span that survives backticks and pipes inside a table. */
export function mdCode(s: string): string {
  const clean = s.replace(/\r?\n/g, " ").replace(/\|/g, "\\|");
  const ticks = clean.includes("`") ? "``" : "`";
  const padded = ticks === "``" ? ` ${clean} ` : clean;
  return `${ticks}${padded}${ticks}`;
}

function mdLink(text: string, url: string): string {
  if (!/^https?:\/\//.test(url)) return mdText(text);
  return `[${mdText(text)}](${url.replace(/[()\s]/g, (c) => encodeURIComponent(c))})`;
}

function fixCell(f: ReportFinding): string {
  if (f.severity === "info") return f.check ? "Check yourself" : "Note";
  return f.fixable ? "Auto" : "Manual";
}

function headline(r: CheckReport): string {
  const s = r.summary;
  if (s.total === 0) {
    const window = r.options.withinDays !== undefined ? ` due within ${plural(r.options.withinDays, "day")}` : "";
    return `**No breaking lines found${window}.** Scanned ${plural(r.filesScanned, "file")}.`;
  }
  let line = `**${countParts(r.findings).join(", ")}.**`;
  const dates = datesSentence(r);
  if (dates) line += ` ${dates}`;
  if (s.fixableLines) line += ` ${plural(s.fixableLines, "line")} can be fixed with \`npx breakdate fix --write\`.`;
  return line;
}

function providerCell(ev: ReportEvent): string {
  return `${mdText(providerName(ev.provider))}${ev.confidence === "tracker" ? ` (${confidenceLabel(ev.confidence)})` : ""}`;
}

function sourceCell(ev: ReportEvent): string {
  return ev.sourceUrl ? mdLink(ev.sourceTitle ?? "Source", ev.sourceUrl) : "";
}

function where(f: ReportFinding): string {
  return mdCode(`${f.displayFile}:${f.line}:${f.column}`);
}

interface Section {
  head: string[];
  rows: string[];
}

function dateSection(g: DateGroup): Section {
  const when = g.daysLeft < 0 ? `already past, ${daysLeftText(g.daysLeft)}` : daysLeftText(g.daysLeft);
  const head = [`#### ${formatDate(g.date)} (${when})`, "", "| Provider | What breaks | Where | Fix | Source |", "| --- | --- | --- | --- | --- |"];
  const rows: string[] = [];
  for (const ev of g.events) {
    const provider = providerCell(ev);
    const source = sourceCell(ev);
    for (const f of ev.findings) rows.push(`| ${provider} | ${mdText(f.message)} | ${where(f)} | ${fixCell(f)} | ${source} |`);
  }
  return { head, rows };
}

function size(lines: string[]): number {
  return lines.reduce((n, l) => n + l.length + 1, 0);
}

function sectionSize(s: Section): number {
  return size(s.head) + size(s.rows) + 1;
}

const PAST_INTRO = "These dates are before today. Lines that still use them may already fail.";

/** One row per past event: date, provider, what, how many lines, the first line. */
function pastSummaryRows(past: DateGroup[]): string[] {
  const rows: string[] = [];
  for (const g of past) {
    for (const ev of g.events) {
      const first = ev.findings[0];
      rows.push(
        `| ${formatDate(ev.date)} | ${providerCell(ev)} | ${mdText(ev.title)} | ${countLines(ev.findings).toLocaleString("en-US")} | ${first ? where(first) : ""} | ${sourceCell(ev)} |`,
      );
    }
  }
  return rows;
}

export function renderMarkdown(r: CheckReport): string {
  const head: string[] = ["### Breakdate report", "", headline(r), ""];
  if (r.fail?.failed) {
    head.push(
      `> [!WARNING]`,
      `> ${plural(r.fail.lines, "breaking line")} ${r.fail.lines === 1 ? "is" : "are"} due within ${plural(r.fail.days, "day")} or already past (\`--fail-within ${r.fail.days}d\`).`,
      "",
    );
  }
  const notes = [notScannedLine(r), truncatedLine(r)].filter((x): x is string => !!x).map(mdText);
  const foot: string[] = [
    "",
    ...(notes.length ? [...notes.map((n) => `> ${n}`), ""] : []),
    `<sub>Breakdate ${mdText(r.tool.version)}. Data as of ${formatDate(r.tool.dataAsOf)}. Today is ${formatDate(r.today)}. ` +
      `Scanned ${plural(r.filesScanned, "file")}, skipped ${r.filesSkipped.toLocaleString("en-US")}. ` +
      `"Reported, check vendor" marks dates from a community tracker, not the vendor's own page.</sub>`,
    "",
  ];
  // Room for the body, with some left for the "showing N of M" notes.
  const budget = MARKDOWN_MAX_CHARS - size(head) - size(foot) - 400;

  const upcoming = r.groups.filter((g) => g.daysLeft >= 0).map(dateSection);
  const pastGroups = r.groups.filter((g) => g.daysLeft < 0).reverse();
  const past = pastGroups.map(dateSection);
  const pastHead = ["#### Already past", "", PAST_INTRO, ""];
  const fullSize = upcoming.reduce((n, s) => n + sectionSize(s), 0) + (past.length ? size(pastHead) + past.reduce((n, s) => n + sectionSize(s), 0) : 0);

  const body: string[] = [];
  if (fullSize <= budget) {
    for (const s of upcoming) body.push(...s.head, ...s.rows, "");
    if (past.length) {
      body.push(...pastHead);
      for (const s of past) body.push(...s.head.map((l) => (l.startsWith("#### ") ? `#${l}` : l)), ...s.rows, "");
    }
    return [...head, ...body, ...foot].join("\n").replace(/\n{3,}/g, "\n\n");
  }

  // Not everything fits. Past dates become a summary table; upcoming rows get the rest of the space.
  const summaryHead = [...pastHead, "| Date | Provider | What | Lines | First line | Source |", "| --- | --- | --- | --- | --- | --- |"];
  const summaryRows = pastSummaryRows(pastGroups);
  const summarySize = past.length ? size(summaryHead) + size(summaryRows) + 1 : 0;
  const reserve = past.length ? Math.min(summarySize, Math.floor(budget * PAST_SHARE)) : 0;

  let used = 0;
  let shownUpcoming = 0;
  let cut = false;
  const totalUpcoming = upcoming.reduce((n, s) => n + s.rows.length, 0);
  outer: for (const s of upcoming) {
    if (used + size(s.head) + 1 > budget - reserve) {
      cut = true;
      break;
    }
    body.push(...s.head);
    used += size(s.head) + 1;
    for (const row of s.rows) {
      if (used + row.length + 1 > budget - reserve) {
        cut = true;
        body.push("");
        break outer;
      }
      body.push(row);
      used += row.length + 1;
      shownUpcoming++;
    }
    body.push("");
  }
  if (cut) {
    body.push(
      `_Showing ${plural(shownUpcoming, "upcoming finding")} of ${totalUpcoming.toLocaleString("en-US")}. Run \`npx breakdate check --all\` for the full list._`,
      "",
    );
  }
  if (past.length) {
    body.push(...summaryHead);
    used += size(summaryHead);
    let shownEvents = 0;
    for (const row of summaryRows) {
      if (used + row.length + 1 > budget) break;
      body.push(row);
      used += row.length + 1;
      shownEvents++;
    }
    const pastLines = countLines(pastGroups.flatMap((g) => g.events.flatMap((e) => e.findings)));
    body.push(
      "",
      shownEvents < summaryRows.length
        ? `_Showing ${plural(shownEvents, "past event")} of ${summaryRows.length.toLocaleString("en-US")} (${plural(pastLines, "line")} in all). Run \`npx breakdate check --all\` for every line._`
        : `_${plural(pastLines, "line")} in all. Run \`npx breakdate check --all\` for every line._`,
    );
  }
  return [...head, ...body, ...foot].join("\n").replace(/\n{3,}/g, "\n\n");
}
