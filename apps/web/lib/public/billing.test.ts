import { afterEach, describe, expect, it } from "vitest";
import { makeUser } from "@/lib/billing/test-helpers";
import { subscriptions } from "@/lib/db/schema";
import { resetEnvCache } from "@/lib/env";
import { FOUNDING } from "@/lib/site";
import { useTestDb } from "@/test/helpers/db";
import { foundingOpen, getFoundingSeatsLeft, getReservationCount } from "./billing";

function setCoupon(value: string | undefined) {
  if (value === undefined) delete process.env.STRIPE_COUPON_FOUNDING;
  else process.env.STRIPE_COUPON_FOUNDING = value;
  resetEnvCache();
}

afterEach(() => setCoupon(undefined));

describe("founding seats on public pages", () => {
  const t = useTestDb();

  it("are hidden when no founding coupon is set up, because checkout would charge the full price", async () => {
    setCoupon(undefined);
    expect(await getFoundingSeatsLeft()).toBeNull();
  });

  it("count down from 50 when the coupon is set up", async () => {
    setCoupon("breakdate-founding");
    expect(await getFoundingSeatsLeft()).toBe(FOUNDING.seats);
    const user = await makeUser(t.db);
    await t.db.insert(subscriptions).values({
      userId: user.id,
      stripeSubscriptionId: "sub_founding_1",
      stripeCustomerId: "cus_test",
      plan: "care",
      status: "active",
      founding: true,
    });
    expect(await getFoundingSeatsLeft()).toBe(FOUNDING.seats - 1);
  });

  it("reach 0 when every seat is taken, and the founding line closes", async () => {
    setCoupon("breakdate-founding");
    const user = await makeUser(t.db);
    await t.db.insert(subscriptions).values(
      Array.from({ length: FOUNDING.seats }, (_, i) => ({
        userId: user.id,
        stripeSubscriptionId: `sub_founding_${i}`,
        stripeCustomerId: "cus_test",
        plan: "care" as const,
        status: "active" as const,
        founding: true,
      })),
    );
    const left = await getFoundingSeatsLeft();
    expect(left).toBe(0);
    expect(foundingOpen(left)).toBe(false);
  });

  it("count reservations", async () => {
    expect(await getReservationCount()).toBe(0);
  });
});

describe("founding seats when the database is unreachable", () => {
  it("are hidden, not guessed", async () => {
    // No useTestDb() here, so getDb() throws, as it would with a broken database.
    setCoupon("breakdate-founding");
    expect(await getFoundingSeatsLeft()).toBeNull();
    expect(await getReservationCount()).toBeNull();
  });
});

describe("foundingOpen", () => {
  it("is true only for a known count above 0", () => {
    expect(foundingOpen(null)).toBe(false);
    expect(foundingOpen(0)).toBe(false);
    expect(foundingOpen(1)).toBe(true);
  });
});
