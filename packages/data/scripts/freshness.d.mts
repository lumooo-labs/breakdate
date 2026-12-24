// Types for freshness.mjs.

export type Via = "html" | "markdown" | "md-file";

export interface PageEventRef {
  id: string;
  date: string;
  noticeDate?: string;
}

export interface SourcePage {
  url: string;
  title: string;
  events: PageEventRef[];
}

export interface LockEntry {
  /** which answer was read: the page as HTML, the page asked for as markdown, or a ".md" copy */
  via: Via;
  /** sha256 of the sorted lines that hold a date */
  lines: string;
  /** sorted unique ISO dates found on the page */
  dates: string[];
}

export interface Lock {
  about: string;
  checkedOn: string;
  pages: Record<string, LockEntry>;
}

export interface PageComparison {
  status: "new" | "same" | "changed";
  added: string[];
  removed: string[];
  linesChanged: boolean;
  removedInUse: Array<{ date: string; events: string[] }>;
  addedUnused: string[];
  /** a date the events use left the page, or a date from today on appeared that no event uses */
  material: boolean;
}

export interface ChangedPage extends PageComparison {
  url: string;
  title: string;
  eventCount: number;
}

export interface ReportInput {
  today: string;
  dataAsOf: string;
  checked: number;
  /** material changes */
  changed: ChangedPage[];
  /** other changes, listed but not counted */
  minor?: ChangedPage[];
  gone: Array<{ url: string; status: number; eventCount: number }>;
  failed: Array<{ url: string; reason: string }>;
  fresh: string[];
  /** pages read fine that show no date the check can parse */
  blind?: string[];
}

interface EventLike {
  id: string;
  date: string;
  noticeDate?: string;
  confidence: string;
  sources?: Array<{ url: string; title: string }>;
}

export function findDates(text: string): string[];
export function pageText(body: string, contentType?: string): string;
export function contentText(text: string): string;
export function dateLines(text: string): string[];
export function markdownAlternate(url: string): string | null;
export function sourcePages(events: readonly EventLike[], skip?: readonly string[]): SourcePage[];
export function comparePage(page: SourcePage, prev: Pick<LockEntry, "lines" | "dates"> | undefined, cur: Pick<LockEntry, "lines" | "dates">, today: string): PageComparison;
export function pickRepresentation(candidates: ReadonlyArray<{ via: Via; text: string } | null | undefined>, used: ReadonlySet<string>): { via: Via; text: string } | null;
export function usedDates(page: SourcePage): Set<string>;
export function formatDay(isoDate: string): string;
export function daysBetween(a: string, b: string): number;
export function renderReport(input: ReportInput): string;
export function serializeLock(lock: Lock): string;
