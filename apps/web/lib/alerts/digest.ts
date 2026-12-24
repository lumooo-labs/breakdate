// The weekly Switch List digest: what switches off in the next 7, 30 and 90 days. Owner: web-alerts.
// Pure: built from @breakdate/data and the `today` passed in. No database, no clock.
import { daysBetween } from "@breakdate/core";
import { DATA_AS_OF, events as allEvents, type BreakEvent } from "@breakdate/data";

export interface DigestEntry {
  /** ISO date. */
  date: string;
  daysLeft: number;
  /** One line: the first event's title, plus the other models on the same date from the same vendor. */
  label: string;
  provider: string;
  confidence: "official" | "tracker";
  sourceUrl?: string;
  /** How many dataset events this line stands for. */
  events: number;
}

export interface DigestSection {
  id: "next-7" | "next-30" | "next-90";
  /** "Next 7 days", "In 8 to 30 days", "In 31 to 90 days" */
  title: string;
  /** Up to DIGEST_SECTION_LIMIT entries. */
  entries: DigestEntry[];
  /** All entries in this window, shown or not. */
  total: number;
}

export interface Digest {
  today: string;
  /** The Monday of this week (ISO date). */
  weekOf: string;
  dataAsOf: string;
  /** The next official OpenAI dates within 90 days, at most three lines. */
  openai: DigestEntry[];
  sections: DigestSection[];
  /** Entries in the next 30 days (sections one and two). */
  next30: number;
}

export const DIGEST_SECTION_LIMIT = 20;
const WINDOWS: { id: DigestSection["id"]; title: string; from: number; to: number }[] = [
  { id: "next-7", title: "Next 7 days", from: 0, to: 7 },
  { id: "next-30", title: "In 8 to 30 days", from: 8, to: 30 },
  { id: "next-90", title: "In 31 to 90 days", from: 31, to: 90 },
];

/** The Monday on or before `today` (ISO dates, UTC). */
export function mondayOf(today: string): string {
  const d = new Date(`${today}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) throw new Error(`Expected an ISO date, got "${today}"`);
  const back = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - back);
  return d.toISOString().slice(0, 10);
}

function label(group: readonly BreakEvent[]): string {
  const [first, ...rest] = group;
  if (!first) return "";
  if (rest.length === 0) return first.title;
  const names = [...new Set(rest.map((e) => e.models?.[0] ?? e.title))];
  const shown = names.slice(0, 4);
  const more = names.length - shown.length;
  const list = more > 0 ? `${shown.join(", ")} and ${more} more` : shown.length === 1 ? shown[0] : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
  return `${first.title}, plus ${list}`;
}

/** Entries between `from` and `to` days from today, inclusive, grouped by date, vendor, kind and confidence. */
export function digestEntries(events: readonly BreakEvent[], today: string, from: number, to: number): DigestEntry[] {
  const groups = new Map<string, BreakEvent[]>();
  for (const e of events) {
    let days: number;
    try {
      days = daysBetween(today, e.date);
    } catch {
      continue;
    }
    if (days < from || days > to) continue;
    const key = `${e.date}|${e.provider}|${e.kind}|${e.confidence}`;
    const list = groups.get(key);
    if (list) list.push(e);
    else groups.set(key, [e]);
  }
  const entries: DigestEntry[] = [];
  for (const group of groups.values()) {
    const first = group[0]!;
    entries.push({
      date: first.date,
      daysLeft: daysBetween(today, first.date),
      label: label(group),
      provider: first.provider,
      confidence: first.confidence,
      sourceUrl: first.sources[0]?.url,
      events: group.length,
    });
  }
  return entries.sort((a, b) => (a.date === b.date ? a.label.localeCompare(b.label) : a.date < b.date ? -1 : 1));
}

export function buildDigest(today: string, events: readonly BreakEvent[] = allEvents): Digest {
  const sections: DigestSection[] = WINDOWS.map((w) => {
    const all = digestEntries(events, today, w.from, w.to);
    return { id: w.id, title: w.title, entries: all.slice(0, DIGEST_SECTION_LIMIT), total: all.length };
  });
  const openai = digestEntries(
    events.filter((e) => e.provider === "openai" && e.confidence === "official"),
    today,
    0,
    90,
  ).slice(0, 3);
  return {
    today,
    weekOf: mondayOf(today),
    dataAsOf: DATA_AS_OF,
    openai,
    sections,
    next30: (sections[0]?.total ?? 0) + (sections[1]?.total ?? 0),
  };
}
