// /models on a phone: every model page is still linked, grouped by date, light enough to load quickly.
// Real data, the clock fixed at 22 Dec 2026 (UTC).
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import ModelsIndex from "@/app/(site)/models/page";
import { modelDays } from "./date-list-data";
import { modelPages, primaryEvent } from "@/lib/public/slugs";

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-22T12:00:00Z"));
});
afterAll(() => vi.useRealTimers());

const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");

describe("/models weight", () => {
  it("links every model page, with the page under 250 KB", () => {
    const m = renderToStaticMarkup(ModelsIndex());
    // Served bytes are about: the layout (under 50 KB) + this markup + the React payload. The lists are a
    // client component, so the payload carries their compact rows (modelDays) instead of the markup again.
    // Before this change the markup alone was 184 KB and the page 610 KB.
    const today = "2026-12-22";
    const all = modelPages().flatMap((page) => {
      const event = primaryEvent(page.events, today);
      return event ? [{ page, event }] : [];
    });
    const byDate = (a: (typeof all)[number], b: (typeof all)[number]) => a.event.date.localeCompare(b.event.date) || a.page.id.localeCompare(b.page.id);
    const upcoming = all.filter((r) => r.event.date >= today).sort(byDate);
    const past = all.filter((r) => r.event.date < today).sort((a, b) => byDate(b, a));
    const rows = JSON.stringify([modelDays(upcoming, today, true), modelDays(past, today, false)]);
    expect(Buffer.byteLength(m)).toBeLessThan(85_000);
    expect(Buffer.byteLength(rows)).toBeLessThan(40_000);
    expect(50_000 + Buffer.byteLength(m) + 1.2 * Buffer.byteLength(rows)).toBeLessThan(250_000);
    const pages = modelPages();
    expect(pages.length).toBeGreaterThan(400);
    for (const p of pages) expect(m).toContain(`href="/models/${p.slug}"`);
  });

  it("keeps one h1, the date and days left for each group, and labels tracker dates", () => {
    const m = renderToStaticMarkup(ModelsIndex());
    expect(m.match(/<h1[ >]/g)).toHaveLength(1);
    const t = text(m);
    expect(t).toContain("14 Jan 2027");
    expect(t).toContain("23 days left");
    expect(t).toContain("Reported, check vendor");
    expect(t).not.toMatch(/[\u2013\u2014]|\bNaN\b|\bundefined\b/);
  });
});
