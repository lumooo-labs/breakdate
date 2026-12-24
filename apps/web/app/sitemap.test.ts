import { afterEach, describe, expect, it, vi } from "vitest";
import robots from "./robots";
import sitemap from "./sitemap";
import { DATA_AS_OF, events } from "@breakdate/data";
import { recentlyPast, upcomingEvents } from "@/lib/public/events";
import { modelPages } from "@/lib/public/slugs";

afterEach(() => vi.unstubAllEnvs());

describe("sitemap and robots", () => {
  it("lists the public pages, every model page and every error page, with absolute URLs", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://example.test");
    const urls = sitemap().map((u) => u.url);
    expect(urls).toContain("https://example.test/");
    expect(urls).toContain("https://example.test/calendar");
    expect(urls).toContain("https://example.test/models/gpt-4o");
    expect(urls).toContain("https://example.test/errors/model-not-found");
    expect(urls).toContain("https://example.test/licence-keys");
    expect(urls).toContain("https://example.test/alerts");
    expect(urls.filter((u) => u.includes("/models/")).length).toBe(modelPages().length);
    expect(new Set(urls).size).toBe(urls.length);
    expect(urls).toContain("https://example.test/r/example");
    expect(urls).toContain("https://example.test/r/example/white-label");
    // Shared client reports never; only the two example reports under /r/.
    expect(urls.some((u) => u.includes("/app") || u.includes("/api/") || (u.includes("/r/") && !u.includes("/r/example")))).toBe(false);
  });

  it("lists an event page for every upcoming and recently past event, and none for older ones", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://example.test");
    const urls = new Set(sitemap().map((u) => u.url));
    const listed = [...upcomingEvents(events, DATA_AS_OF), ...recentlyPast(events, DATA_AS_OF)];
    expect(listed.length).toBeGreaterThan(0);
    for (const e of listed) expect(urls.has(`https://example.test/calendar/${e.id}`), e.id).toBe(true);
    const shown = new Set(listed.map((e) => e.id));
    const older = events.find((e) => !shown.has(e.id));
    if (older) expect(urls.has(`https://example.test/calendar/${older.id}`)).toBe(false);
    expect([...urls].filter((u) => u.includes("/calendar/")).length).toBe(shown.size);
  });

  it("points robots at the sitemap and keeps private areas out", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://example.test");
    const r = robots();
    expect(r.sitemap).toBe("https://example.test/sitemap.xml");
    const rules = Array.isArray(r.rules) ? r.rules[0] : r.rules;
    expect(rules?.disallow).toEqual(expect.arrayContaining(["/app", "/api/", "/r/", "/alerts/confirm", "/alerts/unsubscribe"]));
    expect(rules?.allow).toEqual(expect.arrayContaining(["/", "/r/example"]));
  });
});
