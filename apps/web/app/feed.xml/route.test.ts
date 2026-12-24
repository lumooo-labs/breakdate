import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("GET /feed.xml", () => {
  it("returns RSS of upcoming dates with absolute links", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-22T12:00:00Z"));
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://example.test");
    const res = GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/rss+xml; charset=utf-8");
    const xml = await res.text();
    expect(xml).toContain("<rss version=\"2.0\"");
    expect(xml).toContain("<link>https://example.test/models/gpt-4o</link>");
    expect(xml).not.toContain("<guid isPermaLink=\"false\">anthropic-2026-11-30");
  });
});
