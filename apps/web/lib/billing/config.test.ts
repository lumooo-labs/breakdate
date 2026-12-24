// When paid buttons show, and what a live Stripe key needs before anything is sold.
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PlanButton, ReserveButton } from "@/components/public/PlanButton";
import { PlanCards } from "@/components/public/PlanCards";
import { resetEnvCache } from "@/lib/env";
import { isConfigured, missingFor, onSale } from "./config";
import { clearStripeEnv, setStripeEnv } from "./test-helpers";

const LEGAL = { SUPPORT_EMAIL: "support@example.test", LEGAL_ENTITY_NAME: "Example Ltd", LEGAL_COUNTRY: "Exampleland" };
const LIVE = { STRIPE_SECRET_KEY: "sk_live_breakdate_fake_key" };

afterEach(() => {
  vi.unstubAllEnvs();
  for (const k of Object.keys(LEGAL)) delete process.env[k];
  clearStripeEnv();
});

describe("selling with a live Stripe key", () => {
  it("needs a support address and the company behind the site", () => {
    setStripeEnv(LIVE);
    for (const a of ["care", "agency", "fixnow", "reservation"] as const) {
      expect(missingFor(a), a).toEqual(["SUPPORT_EMAIL", "LEGAL_ENTITY_NAME", "LEGAL_COUNTRY"]);
    }
    // A customer who already pays can still manage or cancel, and Stripe can still report.
    expect(isConfigured("portal")).toBe(true);
    expect(isConfigured("webhook")).toBe(true);
    setStripeEnv({ ...LIVE, ...LEGAL });
    expect(isConfigured("care")).toBe(true);
  });

  it("does not ask for them with a test key", () => {
    setStripeEnv();
    expect(isConfigured("care")).toBe(true);
  });
});

describe("a Stripe test key", () => {
  it("never sells on a public site, where anyone could pay with the published test card", () => {
    vi.stubEnv("NODE_ENV", "production");
    setStripeEnv({ ...LEGAL, NEXT_PUBLIC_SITE_URL: "https://breakdate.dev" });
    for (const a of ["care", "agency", "fixnow", "reservation"] as const) expect(onSale(a), a).toBe(false);
    setStripeEnv({ ...LEGAL, NEXT_PUBLIC_SITE_URL: "https://localhost.example.com" });
    expect(onSale("care")).toBe(false);
  });

  it("works in a production build on your own machine", () => {
    vi.stubEnv("NODE_ENV", "production");
    setStripeEnv({ NEXT_PUBLIC_SITE_URL: "http://localhost:3000" });
    expect(onSale("care")).toBe(true);
  });
});

describe("paid buttons", () => {
  const show = () =>
    [PlanCards({ foundingLeft: null }), createElement(PlanButton, { plan: "care", children: "Start Care" }), createElement(ReserveButton, null, "Reserve")]
      .map((el) => renderToStaticMarkup(el))
      .join("");

  it("are replaced by a note on a production site that cannot take the payment", () => {
    vi.stubEnv("NODE_ENV", "production");
    resetEnvCache();
    expect(onSale("care")).toBe(false);
    const m = show();
    expect(m).not.toMatch(/api\/billing|plan=fixnow/);
    expect(m.match(/Not on sale yet/g)).toHaveLength(5);
  });

  it("show once Stripe is set up, and always in development", () => {
    expect(show()).toMatch(/api\/billing\/checkout/);
    vi.stubEnv("NODE_ENV", "production");
    setStripeEnv({ ...LIVE, ...LEGAL });
    const m = show();
    expect(m).toMatch(/api\/billing\/checkout/);
    expect(m).toMatch(/plan=fixnow/);
    expect(m).not.toContain("Not on sale yet");
  });
});
