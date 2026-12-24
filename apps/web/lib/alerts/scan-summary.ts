// Turns a stored scan into what an alert email needs. Owner: web-alerts.
// Pure: no database, no clock. Dates and titles come from @breakdate/data at call time, so an email
// never shows a date the dataset no longer has, even when the scan is a few days old.
import { daysBetween, type Finding, type ScanResult } from "@breakdate/core";
import { getEvent, type BreakEvent } from "@breakdate/data";

export interface AlertGroup {
  eventId: string;
  /** ISO date the event breaks, from the current dataset. */
  date: string;
  /** Whole UTC days from today; negative when already past. */
  daysLeft: number;
  title: string;
  confidence: "official" | "tracker";
  sourceUrl?: string;
  /** Breaking lines in the repo for this event. */
  lines: number;
}

export interface ScanSummary {
  /** Events with breaking lines, by date then title. */
  groups: AlertGroup[];
  breakingLines: number;
  /**
   * The earliest break date on or after today, with the lines that break on it. confidence is
   * "official" when at least one event on that date has an official source, else "tracker".
   */
  earliest?: { date: string; daysLeft: number; lines: number; confidence: "official" | "tracker" };
  /** Keys of every breaking finding, sorted. See findingKeys(). */
  keys: string[];
}

/** Most finding keys kept per watch. Past this, new-finding detection looks at the first ones only. */
export const MAX_FINDING_KEYS = 5000;

type Lookup = (id: string) => BreakEvent | undefined;

function isFinding(f: unknown): f is Finding {
  if (!f || typeof f !== "object") return false;
  const x = f as Record<string, unknown>;
  return typeof x.eventId === "string" && typeof x.file === "string" && typeof x.match === "string" && typeof x.date === "string";
}

function breakingFindings(result: ScanResult | null | undefined): Finding[] {
  const list = result && Array.isArray(result.findings) ? (result.findings as unknown[]) : [];
  return list.filter(isFinding).filter((f) => f.severity === "breaks");
}

/**
 * One key per breaking finding: event, file, matched text and which occurrence it is in that file.
 * Line numbers are left out so edits elsewhere in a file do not look like new findings; a second
 * use of the same model in the same file still gets a new key.
 */
export function findingKeys(findings: readonly Finding[]): string[] {
  const sorted = [...findings].sort((a, b) =>
    a.file === b.file ? a.line - b.line || a.column - b.column : a.file < b.file ? -1 : 1,
  );
  const seen = new Map<string, number>();
  const keys: string[] = [];
  for (const f of sorted) {
    const base = `${f.eventId}|${f.file}|${f.match}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    keys.push(`${base}|${n}`);
  }
  return [...new Set(keys)].sort().slice(0, MAX_FINDING_KEYS);
}

/** Keys in `current` that were not in `previous`. */
export function newKeys(previous: readonly string[] | null | undefined, current: readonly string[]): string[] {
  const before = new Set(previous ?? []);
  return current.filter((k) => !before.has(k));
}

function safeDays(today: string, date: string): number | null {
  try {
    return daysBetween(today, date);
  } catch {
    return null;
  }
}

export function summarizeScan(result: ScanResult | null | undefined, today: string, lookup: Lookup = getEvent): ScanSummary {
  const findings = breakingFindings(result);
  const byEvent = new Map<string, AlertGroup>();
  for (const f of findings) {
    const existing = byEvent.get(f.eventId);
    if (existing) {
      existing.lines += 1;
      continue;
    }
    const event = lookup(f.eventId);
    const date = event?.date ?? f.date;
    const daysLeft = safeDays(today, date);
    if (daysLeft === null) continue;
    byEvent.set(f.eventId, {
      eventId: f.eventId,
      date,
      daysLeft,
      title: event?.title ?? f.message,
      confidence: event?.confidence ?? f.confidence,
      sourceUrl: event?.sources[0]?.url ?? f.docsUrl,
      lines: 1,
    });
  }
  const groups = [...byEvent.values()].sort((a, b) => (a.date === b.date ? a.title.localeCompare(b.title) : a.date < b.date ? -1 : 1));
  const upcoming = groups.filter((g) => g.daysLeft >= 0);
  const first = upcoming[0];
  const onFirst = first ? upcoming.filter((g) => g.date === first.date) : [];
  const earliest = first
    ? {
        date: first.date,
        daysLeft: first.daysLeft,
        lines: onFirst.reduce((n, g) => n + g.lines, 0),
        confidence: onFirst.some((g) => g.confidence === "official") ? ("official" as const) : ("tracker" as const),
      }
    : undefined;
  return {
    groups,
    breakingLines: groups.reduce((n, g) => n + g.lines, 0),
    ...(earliest ? { earliest } : {}),
    keys: findingKeys(findings),
  };
}
