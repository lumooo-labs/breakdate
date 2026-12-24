import { describe, expect, it } from "vitest";
import { useTestDb } from "@/test/helpers/db";
import { metricsDaily } from "@/lib/db/schema";
import { count, EVENT_NAME, getMetrics, METRIC_EVENTS, utcDay } from "./metrics";

const t = useTestDb();

describe("metrics", () => {
  it("counts events per UTC day", async () => {
    await count("check_run");
    await count("check_run");
    await count("badge_served", 3);
    await count("check_run", 1, { day: "2020-01-15" });
    const today = utcDay();
    const rows = await getMetrics({ from: "2020-01-01", to: "2099-12-31" });
    const byKey = Object.fromEntries(rows.map((r) => [`${r.day}:${r.event}`, r.count]));
    expect(byKey[`${today}:check_run`]).toBe(2);
    expect(byKey[`${today}:badge_served`]).toBe(3);
    expect(byKey["2020-01-15:check_run"]).toBe(1);
  });

  it("ignores bad event names and amounts", async () => {
    await count("Bad Name");
    await count("x".repeat(80));
    await count("check_run", 0);
    await count("check_run", 1.5);
    expect(await t.db.select().from(metricsDaily)).toEqual([]);
  });

  it("never throws when the database fails", async () => {
    await t.client.exec("DROP TABLE metrics_daily");
    await expect(count("check_run")).resolves.toBeUndefined();
  });

  it("lists the event names areas use, all valid", () => {
    for (const e of ["payment_failed", "alert_subscribed", "check_run", "badge_served"]) expect(METRIC_EVENTS).toContain(e);
    for (const e of METRIC_EVENTS) expect(EVENT_NAME.test(e)).toBe(true);
  });

  it("formats UTC days", () => {
    expect(utcDay(new Date("2026-12-22T23:59:59Z"))).toBe("2026-12-22");
  });
});
