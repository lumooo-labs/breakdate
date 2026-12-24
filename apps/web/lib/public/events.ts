// Event lists for the public pages: grouping, filters, wording and links. Owner: web-public.
// Pure functions over BreakEvent[]; callers pass `today` (UTC, YYYY-MM-DD) like @breakdate/core.
import type { BreakEvent, EventKind } from "@breakdate/data";
import { LUNA_RULE } from "@breakdate/core";
import { monthKey, monthLabel } from "./dates";
import { isBreakingKind, isKind, KIND_ORDER, kindLabel, providerLabel, providerSurface } from "./providers";
import { modelHref } from "./slugs";

export interface DateGroup {
  date: string;
  events: BreakEvent[];
}

export interface MonthGroup {
  /** "2027-01" */
  key: string;
  /** "January 2027" */
  label: string;
  events: BreakEvent[];
}

const byDate = (a: BreakEvent, b: BreakEvent) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id);

/** Events on or after today, oldest first. */
export function upcomingEvents(list: readonly BreakEvent[], today: string): BreakEvent[] {
  return list.filter((e) => e.date >= today).sort(byDate);
}

/** Events in the `days` before today, newest first. */
export function recentlyPast(list: readonly BreakEvent[], today: string, days = 60): BreakEvent[] {
  const t = Date.parse(`${today}T00:00:00Z`);
  const from = new Date(t - days * 86_400_000).toISOString().slice(0, 10);
  return list.filter((e) => e.date < today && e.date >= from).sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
}

/** Consecutive events with the same date, in the order given. */
export function groupByDate(list: readonly BreakEvent[]): DateGroup[] {
  const out: DateGroup[] = [];
  for (const e of list) {
    const last = out[out.length - 1];
    if (last && last.date === e.date) last.events.push(e);
    else out.push({ date: e.date, events: [e] });
  }
  return out;
}

/** Consecutive events in the same month, in the order given. */
export function groupByMonth(list: readonly BreakEvent[]): MonthGroup[] {
  const out: MonthGroup[] = [];
  for (const e of list) {
    const key = monthKey(e.date);
    const last = out[out.length - 1];
    if (last && last.key === key) last.events.push(e);
    else out.push({ key, label: monthLabel(key), events: [e] });
  }
  return out;
}

export interface NextDatesOptions {
  /** Only dates read on the vendor's own page. Default true. */
  officialOnly?: boolean;
  /** Only shutdowns (no price or plan changes). Default true. */
  breakingOnly?: boolean;
}

/** The next `n` dates from today, each with its events. */
export function nextBreakDates(list: readonly BreakEvent[], today: string, n: number, opts: NextDatesOptions = {}): DateGroup[] {
  const { officialOnly = true, breakingOnly = true } = opts;
  const picked = upcomingEvents(list, today).filter(
    (e) => (!officialOnly || e.confidence === "official") && (!breakingOnly || isBreakingKind(e.kind)),
  );
  return groupByDate(picked).slice(0, Math.max(0, n));
}

export interface CalendarFilter {
  provider?: string;
  kind?: EventKind;
}

type Params = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** Read ?provider= and ?kind= and drop anything that is not in the data. */
export function parseCalendarFilter(params: Params, list: readonly BreakEvent[]): CalendarFilter {
  const out: CalendarFilter = {};
  const provider = first(params.provider)?.trim().toLowerCase();
  if (provider && list.some((e) => e.provider === provider)) out.provider = provider;
  const kind = first(params.kind)?.trim();
  if (kind && isKind(kind)) out.kind = kind;
  return out;
}

export function filterEvents(list: readonly BreakEvent[], filter: CalendarFilter): BreakEvent[] {
  return list.filter((e) => (!filter.provider || e.provider === filter.provider) && (!filter.kind || e.kind === filter.kind));
}

export interface Option {
  value: string;
  label: string;
  count: number;
}

/** Providers that appear in `list`, by name, with counts. */
export function providerOptions(list: readonly BreakEvent[]): Option[] {
  const counts = new Map<string, number>();
  for (const e of list) counts.set(e.provider, (counts.get(e.provider) ?? 0) + 1);
  return [...counts.entries()]
    .map(([value, count]) => ({ value, label: providerLabel(value), count }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** Kinds that appear in `list`, in a fixed order, with counts. */
export function kindOptions(list: readonly BreakEvent[]): Option[] {
  return KIND_ORDER.map((k) => ({ value: k, label: kindLabel(k), count: list.filter((e) => e.kind === k).length })).filter((o) => o.count > 0);
}

/** "a", "a or b", "a, b or c" */
export function orList(items: readonly string[]): string {
  const u = [...new Set(items)];
  if (u.length <= 1) return u[0] ?? "";
  return `${u.slice(0, -1).join(", ")} or ${u[u.length - 1]}`;
}

/** "a", "a and b", "a, b and c" */
export function andList(items: readonly string[]): string {
  const u = [...new Set(items)];
  if (u.length <= 1) return u[0] ?? "";
  return `${u.slice(0, -1).join(", ")} and ${u[u.length - 1]}`;
}

/**
 * Who is affected, in one sentence. Model events name the IDs and where the calls go; other
 * events have no structured audience, so they return undefined and the page shows the summary.
 */
export function affectedText(e: BreakEvent, maxModels = 4): string | undefined {
  const models = e.models ?? [];
  if (models.length > 0) {
    const shown = models.slice(0, maxModels);
    const more = models.length - shown.length;
    const names = more > 0 ? `${shown.join(", ")} and ${more} more` : orList(shown);
    return `Code that calls ${names} through ${providerSurface(e.provider)}.`;
  }
  if (e.endpoints?.length) return `Code that calls ${orList(e.endpoints)} on ${providerLabel(e.provider)}.`;
  return undefined;
}

/** The page that explains an event: its first model's page, else its own page under /calendar. */
export function eventHref(e: BreakEvent): string {
  for (const id of e.models ?? []) {
    const href = modelHref(id);
    if (href) return href;
  }
  return `/calendar/${eventAnchor(e)}`;
}

/** HTML id for an event's row on /calendar. Event ids are already lowercase slugs. */
export function eventAnchor(e: BreakEvent): string {
  return e.id;
}

const REPORTED_PREFIX = /^reported:\s*/i;

/**
 * Title for places with no confidence badge (RSS, .ics). Tracker titles in the data already start
 * with "Reported: ", so that prefix is dropped and "(reported, check vendor)" is added once.
 */
export function labelledTitle(e: Pick<BreakEvent, "title" | "confidence">): string {
  if (e.confidence !== "tracker") return e.title;
  return `${e.title.replace(REPORTED_PREFIX, "")} (reported, check vendor)`;
}

/** The title with no "Reported: " prefix, for text that states the confidence on its own line. */
export function bareTitle(e: Pick<BreakEvent, "title" | "confidence">): string {
  return e.confidence === "tracker" ? e.title.replace(REPORTED_PREFIX, "") : e.title;
}

export function hasLunaRule(e: BreakEvent): boolean {
  return (e.migrationRules ?? []).includes(LUNA_RULE);
}

export interface Headline {
  date: string;
  /** Base model names, e.g. ["gpt-4o", "gpt-4o-mini", "gpt-4.1", "gpt-4.1-mini"] */
  models: string[];
  replacement?: string;
  events: BreakEvent[];
  sourceUrl?: string;
  sourceTitle?: string;
}

const HEADLINE_ORDER = ["gpt-4o", "gpt-4o-mini", "gpt-4.1", "gpt-4.1-mini"];

/** Sorts model IDs the way the site names them: the headline models in their order, then by name. */
export function modelOrder(a: string, b: string): number {
  const ia = HEADLINE_ORDER.indexOf(a);
  const ib = HEADLINE_ORDER.indexOf(b);
  return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
}

/**
 * The OpenAI shutdown the product leads with: the earliest date whose OpenAI events carry the
 * gpt-6-luna migration rule (14 Jan 2027 in the 22 Dec 2026 data).
 */
export function headlineShutdown(list: readonly BreakEvent[]): Headline | undefined {
  const luna = list.filter((e) => e.provider === "openai" && hasLunaRule(e)).sort(byDate);
  const date = luna[0]?.date;
  if (!date) return undefined;
  const evs = luna.filter((e) => e.date === date);
  const models = evs.map((e) => e.models?.[0]).filter((m): m is string => Boolean(m));
  models.sort(modelOrder);
  const src = evs[0]?.sources[0];
  return { date, models, replacement: evs[0]?.replacements?.[0], events: evs, sourceUrl: src?.url, sourceTitle: src?.title };
}
