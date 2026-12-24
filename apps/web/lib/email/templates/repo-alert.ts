// Repo countdown and new-findings email. Owner: web-alerts.
import { formatDate } from "@breakdate/core";
import type { AlertGroup } from "@/lib/alerts/scan-summary";
import { footerBlocks, httpUrl, plural, renderEmail, type Block, type Inline, type RenderedEmail } from "./render";

export interface RepoAlertInput {
  /** "owner/name" */
  repo: string;
  /** ISO date the email is sent. */
  today: string;
  /** countdown: a 30, 7 or 1 day threshold. new-findings: a check found new breaking lines. */
  reason: "countdown" | "new-findings";
  /**
   * Earliest break date on or after today. Required for countdown emails. confidence: "official"
   * when an event on that date has an official source. When left out it is worked out from
   * `groups`, and a date with no official group there counts as reported.
   */
  earliest?: { date: string; daysLeft: number; lines: number; confidence?: "official" | "tracker" };
  /** New breaking lines since the last check, if any. */
  newLines?: number;
  /** Events with breaking lines, by date. */
  groups: readonly AlertGroup[];
  /** ISO date of the scan the numbers come from. */
  checkedOn: string;
  commitSha?: string | null;
  checkUrl: string;
  unsubscribeUrl: string;
}

const MAX_GROUPS = 12;

/** "23 days left", "1 day left", "today", "3 days ago" */
function daysText(days: number): string {
  if (days === 0) return "today";
  if (days > 0) return `${plural(days, "day")} left`;
  return `${plural(-days, "day")} ago`;
}

/** True when the earliest date has no official source, so every mention must say "reported". */
function earliestIsReported(input: RepoAlertInput): boolean {
  const e = input.earliest;
  if (!e) return false;
  if (e.confidence) return e.confidence === "tracker";
  return !input.groups.some((g) => g.date === e.date && g.confidence === "official");
}

const REPORTED = "reported, check vendor";

function subjectFor(input: RepoAlertInput): string {
  const e = input.earliest;
  if (input.reason === "countdown" && e) {
    const when = e.daysLeft === 0 ? "today" : e.daysLeft === 1 ? "tomorrow" : `in ${e.daysLeft} days`;
    const label = earliestIsReported(input) ? `, ${REPORTED}` : "";
    return `${input.repo} breaks ${when} (${formatDate(e.date)}${label})`;
  }
  return `New breaking lines in ${input.repo}`;
}

function groupItem(g: AlertGroup): Inline[] {
  const parts: Inline[] = [
    { strong: formatDate(g.date) },
    ` (${daysText(g.daysLeft)}): ${g.title}. ${plural(g.lines, "line")}. `,
    g.confidence === "official" ? "Official." : "Reported, check vendor.",
  ];
  const href = httpUrl(g.sourceUrl);
  if (href) parts.push(" ", { text: "Source", href });
  return parts;
}

export function repoAlertEmail(input: RepoAlertInput): RenderedEmail {
  const { repo, earliest } = input;
  const reported = earliestIsReported(input);
  const blocks: Block[] = [];

  if (input.reason === "countdown" && earliest) {
    blocks.push({ kind: "h", text: `${repo} breaks on ${formatDate(earliest.date)}${reported ? ` (${REPORTED})` : ""}` });
    const when =
      earliest.daysLeft === 0 ? "That is today." : earliest.daysLeft === 1 ? "That is tomorrow." : `That is ${earliest.daysLeft} days from today.`;
    const note = reported ? " This date is reported, not announced by the vendor. Check the vendor's page before you plan around it." : "";
    blocks.push({
      kind: "p",
      parts: [`${plural(earliest.lines, "line")} in `, { strong: repo }, ` stop working on ${formatDate(earliest.date)}. ${when}${note}`],
    });
    if (input.newLines && input.newLines > 0) {
      blocks.push({ kind: "p", parts: [`The latest check also found ${plural(input.newLines, "new breaking line")}.`] });
    }
  } else {
    blocks.push({ kind: "h", text: `New breaking lines in ${repo}` });
    blocks.push({
      kind: "p",
      parts: [`The latest check of `, { strong: repo }, ` found ${plural(input.newLines ?? 0, "new line")} that will stop working.`],
    });
  }

  const shown = input.groups.slice(0, MAX_GROUPS);
  if (shown.length > 0) {
    blocks.push({ kind: "h", text: "What breaks" });
    blocks.push({ kind: "list", items: shown.map(groupItem) });
    if (input.groups.length > shown.length) {
      blocks.push({ kind: "p", parts: [`And ${plural(input.groups.length - shown.length, "more date")} on the check page.`] });
    }
  }

  blocks.push({ kind: "h", text: "Fix it" });
  blocks.push({
    kind: "list",
    items: [
      ["Run ", { code: "npx breakdate fix" }, " in the repo to see the safe changes. Add ", { code: "--write" }, " to apply them."],
      ["See every line: ", { text: input.checkUrl, href: input.checkUrl }],
    ],
  });
  const sha = input.commitSha ? ` at commit ${input.commitSha.slice(0, 7)}` : "";
  blocks.push({
    kind: "small",
    parts: [`Checked on ${formatDate(input.checkedOn)}${sha}. Days are counted from ${formatDate(input.today)}, in UTC.`],
  });

  blocks.push(
    ...footerBlocks({
      reason: `You get this email because you asked for alerts for ${repo}.`,
      unsubscribe: { label: `Stop alerts for ${repo}`, href: input.unsubscribeUrl },
    }),
  );

  const preheader = earliest
    ? `${plural(earliest.lines, "line")} stop working on ${formatDate(earliest.date)}${reported ? ` (${REPORTED})` : ""}. Run npx breakdate fix for the safe changes.`
    : "Run npx breakdate fix for the safe changes.";
  return renderEmail({ subject: subjectFor(input), preheader, blocks });
}
