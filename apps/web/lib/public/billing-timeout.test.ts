// A database that never answers (for example one waking from scale-to-zero) must not hold a public
// page back: the read gives up and the page leaves the number out.
import { afterEach, describe, expect, it, vi } from "vitest";
import { resetEnvCache } from "@/lib/env";
import { getFoundingSeatsLeft, getReservationCount } from "./billing";

vi.mock("@/lib/billing/founding", () => ({
  foundingSeatsLeft: () => new Promise<number>(() => {}),
  reservationCount: () => new Promise<number>(() => {}),
}));

afterEach(() => {
  delete process.env.STRIPE_COUPON_FOUNDING;
  resetEnvCache();
});

describe("billing reads that hang", () => {
  it("time out and return null", async () => {
    process.env.STRIPE_COUPON_FOUNDING = "breakdate-founding";
    resetEnvCache();
    const started = Date.now();
    expect(await getFoundingSeatsLeft(30)).toBeNull();
    expect(await getReservationCount(30)).toBeNull();
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
