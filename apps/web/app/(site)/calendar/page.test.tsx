// /calendar on a phone: every upcoming entry stays on the page, light enough to load quickly.
// The details of each entry (summary, replacement, where to move, every source) live one link away
// on /calendar/[id]. Real data, the clock fixed at 22 Dec 2026 (UTC).
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { events, getEvent } from "@breakdate/data";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { eventDays } from "@/components/public/date-list-data";
import { recentlyPast, upcomingEvents } from "@/lib/public/events";
import EventPage, { dynamic, generateMetadata } from "./[id]/page";
import CalendarPage from "./page";

const TODAY = "2026-12-22";

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`));
});
afterAll(() => vi.useRealTimers());

const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");

describe("/calendar weight", () => {
  it("lists every upcoming and recent entry, with the page under 300 KB", async () => {
    const m = renderToStaticMarkup(await CalendarPage({ searchParams: Promise.resolve({}) }));
    // Served bytes are about: the layout (under 50 KB) + this markup + the React payload. The lists are a
    // client component, so the payload carries their compact rows (eventDays) instead of the markup again.
    // Before this change the markup alone was 515 KB and the page 1.4 MB.
    const rows = JSON.stringify([eventDays(upcomingEvents(events, TODAY), TODAY), eventDays(recentlyPast(events, TODAY, 60), TODAY)]);
    expect(Buffer.byteLength(m)).toBeLessThan(120_000);
    expect(Buffer.byteLength(rows)).toBeLessThan(45_000);
    expect(50_000 + Buffer.byteLength(m) + 1.2 * Buffer.byteLength(rows)).toBeLessThan(300_000);
    const listed = [...upcomingEvents(events, TODAY), ...recentlyPast(events, TODAY, 60)];
    expect(listed.length).toBeGreaterThan(200);
    for (const e of listed) {
      expect(m).toContain(`id="${e.id}"`);
      expect(m).toContain(`href="/calendar/${e.id}"`);
    }
  });

  it("gives every entry its confidence and a source link, and labels tracker dates", async () => {
    const m = renderToStaticMarkup(await CalendarPage({ searchParams: Promise.resolve({}) }));
    const upcoming = upcomingEvents(events, TODAY);
    for (const e of upcoming.slice(0, 40)) expect(m).toContain(`href="${e.sources[0]!.url.replaceAll("&", "&amp;")}"`);
    const t = text(m);
    expect(t).toContain("Reported, check vendor");
    expect(t).toContain("Official source");
    expect(t).not.toMatch(/[\u2013\u2014]/);
  });
});

describe("the client list renderer", () => {
  it("imports only types and its CSS, so the dataset never reaches the browser bundle", () => {
    const src = readFileSync(fileURLToPath(new URL("../../../components/public/DateLists.tsx", import.meta.url)), "utf8");
    expect(src.startsWith('"use client";')).toBe(true);
    const imports = [...src.matchAll(/^import .*$/gm)].map((x) => x[0]);
    expect(imports.length).toBeGreaterThan(0);
    for (const line of imports) expect(line).toMatch(/^import type |\.module\.css";$/);
  });
});

describe("/calendar/[id]", () => {
  const html = async (id: string) => renderToStaticMarkup(await EventPage({ params: Promise.resolve({ id }) }));

  it("has every detail the calendar line leaves out, with one h1 and its own canonical URL", async () => {
    const e = getEvent("openai-2027-01-14-gpt-4o")!;
    const m = await html(e.id);
    expect(m.match(/<h1[ >]/g)).toHaveLength(1);
    const t = text(m);
    expect(t).toContain(e.title);
    expect(t).toContain(e.summary);
    expect(t).toContain("23 days left");
    expect(t).toContain("Official");
    for (const s of e.sources) expect(m).toContain(`href="${s.url}"`);
    expect(m).toContain('href="/models/gpt-4o"');
    expect(t).not.toMatch(/[\u2013\u2014]|\bNaN\b|\bundefined\b/);
    const meta = await generateMetadata({ params: Promise.resolve({ id: e.id }) });
    expect(meta.alternates?.canonical).toBe(`/calendar/${e.id}`);
    expect(meta.openGraph?.url).toBe(`/calendar/${e.id}`);
    expect(dynamic).toBe("force-dynamic");
  });

  it("shows where to move for a service shutdown and labels tracker dates", async () => {
    const service = events.find((e) => e.kind === "service-shutdown" && e.date >= TODAY && (e.alternatives?.length ?? 0) > 0)!;
    const s = text(await html(service.id));
    expect(s).toContain("Where to move:");
    expect(s).toContain(service.alternatives![0]!.name);
    const tracker = events.find((e) => e.confidence === "tracker" && e.date >= TODAY)!;
    expect(text(await html(tracker.id))).toContain("Reported, check vendor");
  });

  it("is not found for ids that are not events", async () => {
    await expect(html("not-an-event")).rejects.toThrow();
    await expect(html("../etc")).rejects.toThrow();
  });
});
