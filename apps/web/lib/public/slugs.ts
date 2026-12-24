// Model page slugs and the model index behind /models/[id]. Owner: web-public.
//
// Model IDs carry characters that make poor URLs ("amazon.nova-reel-v1:0", "imagegeneration@006",
// "Phi-4"). A slug is the ID in lower case with anything outside a-z, 0-9, "." and "-" turned into
// "-". Dots stay, so gpt-4.1 lives at /models/gpt-4.1. If two IDs ever share a slug, the later one
// (in ID order) gets "-2", "-3" and so on, so every slug is unique and stable for a given dataset.
import { events as allEvents, type BreakEvent } from "@breakdate/data";
import { isPlatform } from "./providers";

/** One page per model ID in model events dated on or after this day (task brief). */
export const MODEL_PAGES_SINCE = "2026-06-01";

export function modelSlug(id: string): string {
  return id
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9.-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "");
}

export interface ModelPage {
  slug: string;
  /** The exact model ID as the vendor writes it. */
  id: string;
  /** Every model event that names this ID, sorted by date then provider. */
  events: BreakEvent[];
}

function isModelEvent(e: BreakEvent): boolean {
  return e.kind === "model-retirement" && (e.models?.length ?? 0) > 0;
}

/** slug -> page, for model events dated on or after `since`. */
export function buildModelPages(list: readonly BreakEvent[], since: string = MODEL_PAGES_SINCE): Map<string, ModelPage> {
  const byId = new Map<string, BreakEvent[]>();
  for (const e of list) {
    if (!isModelEvent(e) || e.date < since) continue;
    for (const id of e.models ?? []) {
      const arr = byId.get(id);
      if (arr) {
        if (!arr.includes(e)) arr.push(e);
      } else byId.set(id, [e]);
    }
  }
  const pages = new Map<string, ModelPage>();
  for (const id of [...byId.keys()].sort()) {
    const base = modelSlug(id) || "model";
    let slug = base;
    for (let n = 2; pages.has(slug); n++) slug = `${base}-${n}`;
    const evs = (byId.get(id) ?? []).slice().sort((a, b) => a.date.localeCompare(b.date) || a.provider.localeCompare(b.provider));
    pages.set(slug, { slug, id, events: evs });
  }
  return pages;
}

let cached: { pages: Map<string, ModelPage>; byId: Map<string, string> } | undefined;

function index() {
  if (!cached) {
    const pages = buildModelPages(allEvents);
    const byId = new Map<string, string>();
    for (const p of pages.values()) byId.set(p.id, p.slug);
    cached = { pages, byId };
  }
  return cached;
}

/** Every model page from the bundled dataset. */
export function modelPages(): ModelPage[] {
  return [...index().pages.values()];
}

export function getModelPage(slug: string): ModelPage | undefined {
  return index().pages.get(slug);
}

/** "/models/gpt-4o" when the ID has a page, else undefined. */
export function modelHref(id: string): string | undefined {
  const slug = index().byId.get(id);
  return slug ? `/models/${slug}` : undefined;
}

/**
 * The event a model page leads with:
 * 1. If the model maker (not a reselling platform) has already shut the model down, the most recent
 *    such shutdown. The model no longer works at its maker, so a later platform date must not
 *    headline the page (on 15 Jan 2027, /models/gpt-4o-mini must not say "14 Apr 2027, Azure").
 *    Platform dates still show under "Other dates".
 * 2. Else the earliest date still to come, preferring the maker over a platform on the same day.
 * 3. Else (only platform dates, all passed) the most recent.
 */
export function primaryEvent(events: readonly BreakEvent[], today: string): BreakEvent | undefined {
  const rank = (e: BreakEvent) => (isPlatform(e.provider) ? 1 : 0);
  const makerGone = events.filter((e) => rank(e) === 0 && e.date < today).sort((a, b) => b.date.localeCompare(a.date));
  if (makerGone[0]) return makerGone[0];
  const upcoming = events.filter((e) => e.date >= today).sort((a, b) => a.date.localeCompare(b.date) || rank(a) - rank(b));
  if (upcoming[0]) return upcoming[0];
  return events.slice().sort((a, b) => b.date.localeCompare(a.date) || rank(a) - rank(b))[0];
}
