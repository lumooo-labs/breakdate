// Data for the long date lists on /calendar and /models, shaped on the server into the few strings
// each line shows. The lists render in a client component (DateLists.tsx), so the page's React
// payload carries these compact rows once instead of a second copy of every element. Never import
// this file from a client component: it pulls in the dataset helpers. Owner: web-weight.
import type { BreakEvent } from "@breakdate/data";
import { daysBetween, formatDate } from "@breakdate/core";
import { countdownTone, daysLeftText } from "@/components/ui/Countdown";
import { bareTitle, groupByDate } from "@/lib/public/events";
import { providerLabel } from "@/lib/public/providers";
import type { ModelPage } from "@/lib/public/slugs";

export type Tone = "breaks" | "changes" | "info";

/** One date heading. `days` and `tone` are left out (not undefined) when the list shows no count. */
export interface DayHead {
  /** "2027-01-14" */
  date: string;
  /** "14 Jan 2027" */
  label: string;
  /** "23 days left" */
  days?: string;
  tone?: Tone;
}

/** One calendar line: event id (also its anchor and /calendar/[id]), title, index into `sources`, 1 if tracker. */
export type EventItem = [id: string, title: string, source: number, tracker: 0 | 1];

export interface EventDay extends DayHead {
  items: EventItem[];
}

/** A model link: the ID when its slug is the same, else [slug, id]. */
export type ModelItem = string | [slug: string, id: string];

/** Model IDs on one date from one provider with one confidence (and, for tracker dates, one source). */
export interface ModelGroup {
  /** "OpenAI" */
  provider: string;
  /** Present for tracker dates: index into `sources`. */
  source?: number;
  items: ModelItem[];
}

export interface ModelDay extends DayHead {
  groups: ModelGroup[];
}

export interface DateListData<D> {
  days: D[];
  /** Source URLs, each once; items point into this list. */
  sources: string[];
}

function head(date: string, today: string, withDays: boolean): DayHead {
  const out: DayHead = { date, label: formatDate(date) };
  if (withDays) {
    try {
      const n = daysBetween(today, date);
      out.days = daysLeftText(n);
      out.tone = countdownTone(n);
    } catch {
      // A date the core cannot count shows without a count.
    }
  }
  return out;
}

function sourceIndex(sources: string[], seen: Map<string, number>, url: string | undefined): number {
  const key = url ?? "";
  let i = seen.get(key);
  if (i === undefined) {
    i = sources.length;
    sources.push(key);
    seen.set(key, i);
  }
  return i;
}

/** Events (already sorted) to date groups of one-line entries. */
export function eventDays(list: readonly BreakEvent[], today: string): DateListData<EventDay> {
  const sources: string[] = [];
  const seen = new Map<string, number>();
  const days = groupByDate(list).map((g) => ({
    ...head(g.date, today, true),
    items: g.events.map((e): EventItem => [e.id, bareTitle(e), sourceIndex(sources, seen, e.sources[0]?.url), e.confidence === "tracker" ? 1 : 0]),
  }));
  return { days, sources };
}

export interface ModelRow {
  page: ModelPage;
  /** The event the model page leads with (primaryEvent). */
  event: BreakEvent;
}

/** Model rows (already sorted) to dates, each split by provider, confidence and (tracker) source. */
export function modelDays(rows: readonly ModelRow[], today: string, withDays: boolean): DateListData<ModelDay> {
  const sources: string[] = [];
  const seen = new Map<string, number>();
  const days: (ModelDay & { keys: string[] })[] = [];
  for (const { page, event } of rows) {
    let day = days[days.length - 1];
    if (!day || day.date !== event.date) {
      day = { ...head(event.date, today, withDays), groups: [], keys: [] };
      days.push(day);
    }
    const tracker = event.confidence === "tracker";
    const key = `${providerLabel(event.provider)}|${tracker ? `t|${event.sources[0]?.url ?? ""}` : "o"}`;
    let i = day.keys.indexOf(key);
    if (i < 0) {
      const group: ModelGroup = { provider: providerLabel(event.provider), items: [] };
      if (tracker) group.source = sourceIndex(sources, seen, event.sources[0]?.url);
      day.groups.push(group);
      day.keys.push(key);
      i = day.groups.length - 1;
    }
    day.groups[i]!.items.push(page.slug === page.id ? page.id : [page.slug, page.id]);
  }
  return {
    days: days.map(({ keys, ...day }) => {
      const order = day.groups.map((g, i) => ({ g, k: keys[i]! })).sort((a, b) => a.k.localeCompare(b.k));
      return { ...day, groups: order.map((x) => x.g) };
    }),
    sources,
  };
}
