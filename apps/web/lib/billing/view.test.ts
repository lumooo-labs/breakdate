import { describe, expect, it } from "vitest";
import { PLANS } from "@/lib/site";
import { clientReportsText, passEndText, priceText, subscriptionStatusText } from "./view";

const d = (iso: string) => new Date(`${iso}T00:00:00Z`);

describe("billing page text", () => {
  it("prices, including the founding price", () => {
    expect(priceText(PLANS.care, false)).toBe("$29/month");
    expect(priceText(PLANS.care, true)).toBe("$19/month (founding price, for life)");
    expect(priceText(PLANS.agency, true)).toBe("$79/month");
    expect(priceText(PLANS.free, false)).toBe("Free");
  });

  it("subscription status in plain words", () => {
    const base = { status: "active", currentPeriodEnd: d("2027-01-22"), cancelAtPeriodEnd: false, cancelAt: null };
    expect(subscriptionStatusText(null)).toBe("Free plan. Public repos only.");
    expect(subscriptionStatusText(base)).toBe("Active. Renews on 22 Jan 2027.");
    expect(subscriptionStatusText({ ...base, cancelAtPeriodEnd: true })).toBe("Cancelled. The plan stays on until 22 Jan 2027, and you will not be charged again.");
    expect(subscriptionStatusText({ ...base, status: "past_due" })).toContain("Update your card in Manage billing");
    expect(subscriptionStatusText({ ...base, status: "trialing" })).toBe("Trial. The first charge is on 22 Jan 2027.");
  });

  it("pass end and report labels", () => {
    expect(passEndText(d("2027-01-21"), d("2026-12-22"))).toBe("Ends 21 Jan 2027 (30 days left)");
    expect(passEndText(d("2026-12-23"), d("2026-12-22"))).toBe("Ends 23 Dec 2026 (1 day left)");
    expect(clientReportsText("white-label")).toBe("White-label");
    expect(clientReportsText("branded")).toBe("With Breakdate branding");
    expect(clientReportsText("none")).toBe("Not included");
  });
});
