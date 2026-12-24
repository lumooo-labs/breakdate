import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("GET /calendar.ics", () => {
  it("returns an iCalendar feed with upcoming and recent dates", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-22T12:00:00Z"));
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://example.test");
    const res = GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/calendar; charset=utf-8");
    const ics = (await res.text()).replace(/\r\n /g, "");
    expect(ics).toContain("UID:openai-2027-01-14-gpt-4o@example.test");
    // 30 days back: 30 Nov 2026 is in, 23 Oct 2026 is out.
    expect(ics).toContain("DTSTART;VALUE=DATE:20261130");
    expect(ics).not.toContain("DTSTART;VALUE=DATE:20261023");
  });
});
