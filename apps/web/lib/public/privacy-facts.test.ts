import { describe, expect, it } from "vitest";
import { EMAIL_LOG_RETENTION_DAYS, UNCONFIRMED_RETENTION_DAYS } from "@/lib/alerts/cron";
import { ALERT_RETENTION, PROCESSORS } from "./privacy-facts";

describe("privacy facts", () => {
  it("match the retention the alerts cron enforces", () => {
    expect(ALERT_RETENTION.unconfirmedDays).toBe(UNCONFIRMED_RETENTION_DAYS);
    expect(ALERT_RETENTION.emailLogDays).toBe(EMAIL_LOG_RETENTION_DAYS);
  });

  it("name each processor once, with an https policy link", () => {
    expect(new Set(PROCESSORS.map((p) => p.name)).size).toBe(PROCESSORS.length);
    for (const p of PROCESSORS) expect(p.policy).toMatch(/^https:\/\//);
  });
});
