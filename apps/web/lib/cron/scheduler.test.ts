import { afterEach, describe, expect, it, vi } from "vitest";
import vercel from "@/vercel.json";
import { createTick, JOBS, RETRY_AFTER_MS, startInternalCron, stopInternalCron } from "./scheduler";

afterEach(() => {
  stopInternalCron();
  vi.restoreAllMocks();
});

function setup(start: string, status: () => number = () => 200) {
  let at = new Date(start);
  const calls: string[] = [];
  const auth = new Set<string | null>();
  const fetchFn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push(String(url));
    auth.add(new Headers(init?.headers).get("authorization"));
    return new Response("{}", { status: status() });
  });
  const tick = createTick({ secret: "s3cret", origin: "http://127.0.0.1:3000", fetch: fetchFn as typeof fetch, now: () => at });
  return { tick, calls, auth, move: (iso: string) => (at = new Date(iso)) };
}
const SCAN = "http://127.0.0.1:3000/api/cron/scan";
const ALERTS = "http://127.0.0.1:3000/api/cron/alerts";

describe("scheduler", () => {
  it("runs the same jobs as vercel.json", () => {
    expect(JOBS.map((j) => j.path).sort()).toEqual(vercel.crons.map((c) => c.path).sort());
  });

  it("scans once an hour and sends alerts once a day from 07:00 UTC", async () => {
    const s = setup("2026-12-28T06:10:00Z");
    await s.tick();
    await s.tick();
    expect(s.calls).toEqual([SCAN]);
    s.move("2026-12-28T07:00:10Z");
    await s.tick();
    await s.tick();
    expect(s.calls).toEqual([SCAN, SCAN, ALERTS]);
    s.move("2026-12-28T08:00:10Z");
    await s.tick();
    expect(s.calls.filter((c) => c === ALERTS)).toHaveLength(1);
    s.move("2026-12-29T07:01:00Z");
    await s.tick();
    expect(s.calls.filter((c) => c === ALERTS)).toHaveLength(2);
    expect([...s.auth]).toEqual(["Bearer s3cret"]);
  });

  it("catches up after a restart later in the day", async () => {
    const s = setup("2026-12-28T15:30:00Z");
    await s.tick();
    expect(s.calls.sort()).toEqual([ALERTS, SCAN]);
  });

  it("tries a failed job again after 10 minutes, and never logs the secret", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    let status = 500;
    const s = setup("2026-12-28T01:00:00Z", () => status);
    await s.tick();
    s.move("2026-12-28T01:05:00Z");
    await s.tick();
    expect(s.calls).toHaveLength(1);
    status = 200;
    s.move(new Date(Date.parse("2026-12-28T01:00:00Z") + RETRY_AFTER_MS).toISOString());
    await s.tick();
    await s.tick();
    expect(s.calls).toHaveLength(2);
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0]![0])).not.toContain("s3cret");
  });

  it("does not start a job that is still running", async () => {
    let finish!: () => void;
    const fetchFn = vi.fn(() => new Promise<Response>((r) => (finish = () => r(new Response("{}")))));
    const tick = createTick({ secret: "x", origin: "http://h", fetch: fetchFn as typeof fetch, now: () => new Date("2026-12-28T01:00:00Z") });
    const first = tick();
    await tick();
    expect(fetchFn).toHaveBeenCalledTimes(1);
    finish();
    await first;
  });
});

describe("startInternalCron", () => {
  it("starts only when asked to, and only with a secret", () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(startInternalCron({ CRON_SECRET: "x" })).toBe(false);
    expect(startInternalCron({ BREAKDATE_INTERNAL_CRON: "1" })).toBe(false);
    expect(error).toHaveBeenCalledTimes(1);
    expect(startInternalCron({ BREAKDATE_INTERNAL_CRON: "1", CRON_SECRET: "x" })).toBe(true);
  });
});
