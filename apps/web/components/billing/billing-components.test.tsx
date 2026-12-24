// Billing forms: the plan picked before sign-in comes back as one button (BIZ-14), and after
// "founding seats are gone" the Care forms go on at the normal price (CH-12).
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ContinueCheckout, continueLabel } from "./ContinueCheckout";
import { PlanChoices } from "./PlanChoices";

const all = { care: true, agency: true, fixnow: true };

describe("ContinueCheckout", () => {
  it("names the plan and price on the button and posts that plan", () => {
    const html = renderToStaticMarkup(<ContinueCheckout plan="agency" foundingSeatsLeft={12} />);
    expect(html).toContain("Continue to checkout: Agency, $79/month");
    expect(html).toContain('action="/api/billing/checkout"');
    expect(html).toContain('name="plan" value="agency"');
    expect(html).not.toContain("full_price");
  });

  it("Care shows the founding price while seats are left, and $29 with full_price after they are gone", () => {
    expect(continueLabel("care", 12)).toBe("Care, $19/month for life");
    expect(continueLabel("care", 0)).toBe("Care, $29/month");
    expect(continueLabel("care", null)).toBe("Care, $29/month");
    expect(continueLabel("fixnow", 12)).toBe("Fix-now, $19 once");
    const gone = renderToStaticMarkup(<ContinueCheckout plan="care" foundingSeatsLeft={12} fullPrice />);
    expect(gone).toContain("Continue to checkout: Care, $29/month");
    expect(gone).toContain('name="full_price" value="1"');
  });

  it("Fix-now: pick the repo and see the counts first, with paying first as the second choice", () => {
    const html = renderToStaticMarkup(<ContinueCheckout plan="fixnow" foundingSeatsLeft={null} />);
    expect(html).toContain("Pick the repo first. You see the counts before you pay.");
    expect(html).not.toContain("You can pick the private repo after paying.");
    expect(html).toContain('href="/app/projects/new?plan=fixnow"');
    // The counts link comes before the pay button.
    expect(html.indexOf('href="/app/projects/new?plan=fixnow"')).toBeLessThan(html.indexOf('name="plan" value="fixnow"'));
    expect(html).toContain("Pay first, pick the repo later: Fix-now, $19 once");
  });
});

describe("PlanChoices", () => {
  it("drops the founding price and sends full_price once the seats are gone", () => {
    const open = renderToStaticMarkup(<PlanChoices subscribed={false} privateRepos={false} foundingSeatsLeft={3} available={all} />);
    expect(open).toContain("3 of 50 seats left");
    expect(open).not.toContain("full_price");
    const gone = renderToStaticMarkup(<PlanChoices subscribed={false} privateRepos={false} foundingSeatsLeft={3} available={all} fullPrice />);
    expect(gone).not.toContain("seats left");
    expect(gone).toContain("$29/month");
    expect(gone).toContain('name="full_price" value="1"');
  });

  it("links Fix-now to the free counts-only check before the pay button", () => {
    const html = renderToStaticMarkup(<PlanChoices subscribed={false} privateRepos={false} foundingSeatsLeft={null} available={all} />);
    const check = html.indexOf('href="/app/projects/new?plan=fixnow"');
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(html.indexOf('name="plan" value="fixnow"'));
  });
});
