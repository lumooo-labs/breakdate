// The dates listed on an /errors page: recent and upcoming shutdowns for the page's provider.
// Owner: web-public.
import { events, type BreakEvent } from "@breakdate/data";
import type { ErrorPage } from "./errors";
import { andList, modelOrder, recentlyPast, upcomingEvents } from "./events";
import { formatDate } from "@breakdate/core";

export function errorPageDates(page: ErrorPage, today: string, n = 6): { upcoming: BreakEvent[]; recent: BreakEvent[] } {
  const pick = (e: BreakEvent) =>
    e.kind === "model-retirement" && (page.slug === "openai-fine-tuning-410" ? e.provider === "openai" && e.fineTunesAffected === true : e.provider === page.provider);
  return {
    upcoming: upcomingEvents(events, today).filter(pick).slice(0, n),
    recent: recentlyPast(events, today, 120).filter(pick).slice(0, n),
  };
}

export interface DateSummaryGroup {
  date: string;
  /** "gpt-5, gpt-5-mini and o3": the first model ID of each event, at most `max`, then "N more". */
  models: string;
}

export interface ErrorDateSummary {
  /** The newest official shutdown date in the last 120 days, with its models. */
  past?: DateSummaryGroup;
  /** The next official shutdown dates, soonest first. */
  next: DateSummaryGroup[];
}

function modelsText(evs: readonly BreakEvent[], max: number): string {
  const ids = [...new Set(evs.map((e) => e.models?.[0]).filter((m): m is string => Boolean(m)))].sort(modelOrder);
  if (ids.length <= max) return andList(ids);
  return `${ids.slice(0, max).join(", ")} and ${ids.length - max} more`;
}

function groupsOf(evs: readonly BreakEvent[], max: number): DateSummaryGroup[] {
  const dates = [...new Set(evs.map((e) => e.date))];
  return dates.map((date) => ({ date, models: modelsText(evs.filter((e) => e.date === date), max) })).filter((g) => g.models !== "");
}

/**
 * What the top of an /errors page names: the models shut down on the newest recent date, and the next
 * dates. Official dates only, so the line under the lead never carries an unchecked date.
 */
export function errorDateSummary(page: ErrorPage, today: string, nextDates = 2, max = 8): ErrorDateSummary | null {
  const { upcoming, recent } = errorPageDates(page, today, 1000);
  const official = (e: BreakEvent) => e.confidence === "official";
  const pastGroups = groupsOf(recent.filter(official), max);
  const nextGroups = groupsOf(upcoming.filter(official), max).slice(0, nextDates);
  if (pastGroups.length === 0 && nextGroups.length === 0) return null;
  return { past: pastGroups[0], next: nextGroups };
}

/** "Shut down on 11 Dec 2026: ... If your code names one of these, check that first." and "Next: ... on 6 Jan 2027, then ...". */
export function errorDateSummaryText(s: ErrorDateSummary): { past?: string; next?: string } {
  const out: { past?: string; next?: string } = {};
  if (s.past) out.past = `Shut down on ${formatDate(s.past.date)}: ${s.past.models}. If your code names one of these, check that first.`;
  if (s.next.length > 0) out.next = `Next: ${s.next.map((g) => `${g.models} on ${formatDate(g.date)}`).join(", then ")}.`;
  return out;
}
