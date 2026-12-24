// Shapes a stored check result for the result page and its full-list pages. Pure: no database, no
// network, no clock (callers pass `today`). Owner: web-weight.
//
// The result page (/check/owner/name) shows every date and event group in one compact list, the
// first few lines, a short fix preview and the first manual steps. Everything else is one plain link
// away: /check/owner/name/findings (every stored finding, 50 a page, or one event's), /steps (every
// stored manual step, 50 a page), /fix.diff (the stored diff as text) and /api/check (JSON).
import { daysBetween, formatDate, groupFindings, type Finding, type FindingGroup } from "@breakdate/core";
import { getEvent } from "@breakdate/data";
import { countdownTone, daysLeftText } from "@/components/ui/Countdown";
import type { CheckSuccess } from "./index";
import { checkPath } from "./repo-name";

/** Date and event groups listed on the result page. More than this, and the rest are on /findings. */
export const GROUPS_SHOWN = 150;
/** Finding rows on the result page ("First lines to change"). */
export const PREVIEW_ROWS = 10;
/** Manual steps on the result page. */
export const STEPS_SHOWN = 10;
/** Characters of the fix diff on the result page, cut at a line end. */
export const DIFF_PREVIEW_CHARS = 6000;
/** Rows per page on /findings (table rows, counting heading rows) and /steps. */
export const PER_PAGE = 50;

/** GET /api/check?repo=Owner/Name: every stored finding as JSON, without a new check. */
export function checkJsonPath(repo: string): string {
  return `/api/check?repo=${encodeURIComponent(repo)}`;
}

/** /check/Owner/Name/findings, optionally one event's findings and a page number. */
export function findingsPath(repo: string, opts: { event?: string; page?: number } = {}): string {
  const q = new URLSearchParams();
  if (opts.event) q.set("event", opts.event);
  if (opts.page && opts.page > 1) q.set("page", String(opts.page));
  const qs = q.toString();
  return `${checkPath(repo)}/findings${qs ? `?${qs}` : ""}`;
}

/** /check/Owner/Name/steps, optionally a page number. */
export function stepsPath(repo: string, page = 1): string {
  return `${checkPath(repo)}/steps${page > 1 ? `?page=${page}` : ""}`;
}

/** /check/Owner/Name/fix.diff: the stored fix diff as plain text. */
export function diffPath(repo: string): string {
  return `${checkPath(repo)}/fix.diff`;
}

/** A page number from the query: a whole number from 1 to `pages`, else 1 (or `pages` if too high). */
export function parsePage(raw: string | string[] | undefined, pages: number): number {
  const s = Array.isArray(raw) ? raw[0] : raw;
  if (typeof s !== "string" || !/^\d{1,6}$/.test(s)) return 1;
  const n = Number(s);
  if (n < 1) return 1;
  return Math.min(n, Math.max(1, pages));
}

export interface Paged<T> {
  items: T[];
  page: number;
  pages: number;
  /** 0-based index of the first item on this page. */
  start: number;
  total: number;
}

export function paginate<T>(all: readonly T[], raw: string | string[] | undefined, perPage = PER_PAGE): Paged<T> {
  const pages = Math.max(1, Math.ceil(all.length / perPage));
  const page = parsePage(raw, pages);
  const start = (page - 1) * perPage;
  return { items: all.slice(start, start + perPage), page, pages, start, total: all.length };
}

/**
 * Pages of findings of at most `maxRows` table rows, where each run of one date and event on a page
 * also takes a heading row (when `headings`). A page of 50 rows from one event holds 49 findings; a
 * page where every finding is a different event holds 25. Page boundaries depend only on the list.
 */
export function paginateFindings(all: readonly Finding[], raw: string | string[] | undefined, headings: boolean, maxRows = PER_PAGE): Paged<Finding> {
  const starts = [0];
  let rows = 0;
  let prev = "";
  for (let i = 0; i < all.length; i++) {
    const f = all[i]!;
    const key = `${f.date}|${f.eventId}`;
    let cost = 1 + (headings && (rows === 0 || key !== prev) ? 1 : 0);
    if (rows > 0 && rows + cost > maxRows) {
      starts.push(i);
      rows = 0;
      cost = headings ? 2 : 1;
    }
    rows += cost;
    prev = key;
  }
  const pages = starts.length;
  const page = parsePage(raw, pages);
  const start = all.length ? starts[page - 1]! : 0;
  const end = page < pages ? starts[page]! : all.length;
  return { items: all.slice(start, end), page, pages, start, total: all.length };
}

/** Lines that a unified diff adds or removes (not the --- and +++ file headers). */
export function changedLineCount(diff: string): number {
  let n = 0;
  for (const l of diff.split("\n")) if ((l.startsWith("+") || l.startsWith("-")) && !l.startsWith("+++") && !l.startsWith("---")) n++;
  return n;
}

/** The start of a diff, cut at a line end. `cut` says whether anything was left out. */
export function diffPreview(diff: string, maxChars = DIFF_PREVIEW_CHARS): { text: string; cut: boolean } {
  if (diff.length <= maxChars) return { text: diff, cut: false };
  const end = diff.lastIndexOf("\n", maxChars);
  return { text: diff.slice(0, end > 0 ? end + 1 : maxChars), cut: true };
}

export interface GroupSummary {
  eventId: string;
  date: string;
  confidence: "official" | "tracker";
  /** Findings for this group in the stored list. */
  stored: number;
  /** Findings for this group in the whole scan (the stored list may be capped per event). */
  total: number;
  breaking: number;
  fixable: number;
}

/**
 * One summary per date and event, in date order, with counts from the whole scan where the stored
 * list was capped: byEvent counts an event's findings before the cap, and is used when the event maps
 * to one date group (an event's findings almost always share its date).
 */
export function summarizeGroups(findings: readonly Finding[], byEvent: Readonly<Record<string, number>> | undefined): GroupSummary[] {
  const groups = groupFindings(findings);
  const datesPerEvent = new Map<string, number>();
  for (const g of groups) datesPerEvent.set(g.eventId, (datesPerEvent.get(g.eventId) ?? 0) + 1);
  return groups.map((g) => {
    const full = byEvent?.[g.eventId];
    const total = full !== undefined && full > g.total && datesPerEvent.get(g.eventId) === 1 ? full : g.total;
    return { eventId: g.eventId, date: g.date, confidence: g.confidence, stored: g.total, total, breaking: g.breaking, fixable: g.fixable };
  });
}

/** Findings in display order: by date, then event, then file, line and column. */
export function orderedFindings(findings: readonly Finding[]): Finding[] {
  return groupFindings(findings).flatMap((g) => g.findings);
}

/** The groups of one event, with whole-scan totals. */
export function eventGroups(check: CheckSuccess, eventId: string): { groups: FindingGroup[]; summaries: GroupSummary[] } {
  const own = check.result.findings.filter((f) => f.eventId === eventId);
  return { groups: groupFindings(own), summaries: summarizeGroups(own, check.result.byEvent) };
}

const n = (x: number) => x.toLocaleString("en-US");
const plural = (x: number, one: string, many: string) => `${n(x)} ${x === 1 ? one : many}`;

/**
 * "336 findings, 300 stop working" (a count the stored list cannot split is left out). No safe-fix
 * count: the scanner marks a finding fixable before the fix plan runs, and the plan can still turn it
 * into a manual step (an old SDK pin, for one), so a per-group count could disagree with the edits the
 * page reports. Fix counts come only from the plan (verdictLead and the fix section).
 */
export function groupCountsText(g: GroupSummary): string {
  const parts = [plural(g.total, "finding", "findings")];
  if (g.total === g.stored && g.breaking > 0 && g.breaking < g.total) parts.push(`${n(g.breaking)} ${g.breaking === 1 ? "stops working" : "stop working"}`);
  return parts.join(", ");
}

/**
 * The verdict's lead on the result page. Counts come from the whole scan; the fix sentence counts the
 * plan's edits and manual steps, never findings, and never says "all" while a step is left.
 * "5 findings in 1 file. 1 line stops working on 14 Jan 2027: OpenAI shuts down gpt-4o-mini.
 * Breakdate can make 2 safe edits in 1 file. 2 steps still need you, listed below."
 */
export function verdictLead(check: CheckSuccess, today: string): string {
  const { result, fix } = check;
  const findings = result.findings;
  const total = Math.max(check.totalFindings, findings.length);
  const breaking = check.breakingCount;
  const capped = total > findings.length;
  const earliest = result.earliest;
  // Lines that name a retiring model with no call in sight. Counted only when the stored list is the whole list.
  const toCheck = capped ? 0 : new Set(findings.filter((f) => f.check).map((f) => `${f.file}\u0000${f.line}`)).size;
  const checkText = toCheck > 0 ? `${plural(toCheck, "line names a retiring model", "lines name a retiring model")}, but Breakdate cannot see a call that uses ${toCheck === 1 ? "it" : "them"}. Check ${toCheck === 1 ? "that line" : "those lines"} yourself.` : "";
  const out: string[] = [];

  if (earliest) {
    const title = getEvent(earliest.eventId)?.title;
    const date = formatDate(earliest.date);
    const past = daysBetween(today, earliest.date) < 0;
    const lines = breaking === 1 ? "1 line" : `${n(breaking)} lines`;
    if (total > breaking) {
      const files = new Set(findings.map((f) => f.file)).size;
      out.push(capped ? `${plural(total, "finding", "findings")}.` : `${plural(total, "finding", "findings")} in ${plural(files, "file", "files")}.`);
    }
    const oneDate = !capped && findings.every((f) => f.severity !== "breaks" || f.date === earliest.date);
    const what = title ? `: ${title}.` : ".";
    if (oneDate) out.push(`${lines} ${past ? "stopped" : breaking === 1 ? "stops" : "stop"} working on ${date}${what}`);
    else out.push(`${lines} ${breaking === 1 ? "stops" : "stop"} working. The first date ${past ? "was" : "is"} ${date}${what}`);
  } else {
    out.push(`${plural(total, "finding is worth a look", "findings are worth a look")}, but ${toCheck ? "Breakdate found no call that stops working" : "nothing stops working"}.`);
  }
  if (checkText) out.push(checkText);

  if (fix) {
    const steps = fix.manualTotal;
    if (fix.edits > 0) {
      out.push(`Breakdate can make ${plural(fix.edits, "safe edit", "safe edits")} in ${plural(fix.filesChanged, "file", "files")}.`);
      if (steps > 0) out.push(`${plural(steps, "step still needs you", "steps still need you")}, listed below.`);
    } else {
      out.push("None can be changed automatically.");
      out.push(steps > 0 ? `${plural(steps, "step needs you", "steps need you")}, listed below.` : "The details are below.");
    }
  } else if (check.fixableCount > 0) {
    out.push(`${plural(check.fixableCount, "finding has", "findings have")} a safe fix. Run npx breakdate fix in the repo to see the edits.`);
  } else {
    out.push("None can be changed automatically. The details are below.");
  }
  return out.join(" ");
}

export type Tone = "breaks" | "changes" | "info";

/** One line of the result page's group list: event id, title, counts, index into `sources`, 1 if tracker. */
export type GroupItem = [eventId: string, title: string, counts: string, source: number, tracker: 0 | 1];

export interface GroupDay {
  date: string;
  label: string;
  days?: string;
  tone?: Tone;
  items: GroupItem[];
}

export interface GroupDays {
  days: GroupDay[];
  /** Source URLs, each once ("" when an event has none). */
  sources: string[];
}

/** Group summaries by date, as the compact rows the client list renders (strings only). */
export function groupDays(groups: readonly GroupSummary[], today: string): GroupDays {
  const sources: string[] = [];
  const seen = new Map<string, number>();
  const days: GroupDay[] = [];
  for (const g of groups) {
    let day = days[days.length - 1];
    if (!day || day.date !== g.date) {
      day = { date: g.date, label: formatDate(g.date), items: [] };
      try {
        const d = daysBetween(today, g.date);
        day.days = daysLeftText(d);
        day.tone = countdownTone(d);
      } catch {
        // No count for a date the core cannot read.
      }
      days.push(day);
    }
    const event = getEvent(g.eventId);
    const url = event?.sources[0]?.url ?? "";
    let i = seen.get(url);
    if (i === undefined) {
      i = sources.length;
      sources.push(url);
      seen.set(url, i);
    }
    day.items.push([g.eventId, event?.title ?? g.eventId, groupCountsText(g), i, g.confidence === "tracker" ? 1 : 0]);
  }
  return { days, sources };
}
