// /signin says exactly what GitHub shares at sign-in. With the app's "Email addresses: read" permission
// (docs/self-hosting.md), that is the public email, or else the primary verified address.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/user", () => ({ getSession: async () => null }));

const { default: SignInPage } = await import("./page");

const text = (m: string) => m.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("/signin", () => {
  it("says sign-in shares the email address, not only a public one", async () => {
    const out = text(renderToStaticMarkup(await SignInPage({ searchParams: Promise.resolve({}) })));
    expect(out).toContain(
      "Signing in shares your GitHub username, avatar and email address (your public one, or else your primary verified address, read-only) with Breakdate.",
    );
    expect(out).not.toContain("public email (if you set one)");
    expect(out).not.toMatch(/[\u2013\u2014]/);
  });

  const page = async (returnTo?: string) =>
    text(renderToStaticMarkup(await SignInPage({ searchParams: Promise.resolve(returnTo ? { returnTo } : {}) })));

  it("names the paid plan the buyer picked, and says Stripe shows the price again", async () => {
    const care = await page("/app/billing?plan=care");
    expect(care).toContain("You picked Care, $29 a month. Sign in with GitHub, then Stripe shows the price again before you pay.");
    expect(care).toContain("Cancel any time from the billing page.");
    expect(care).not.toContain("The free plan watches up to 3 public repos.");
    const agency = await page("/app/billing?plan=agency");
    expect(agency).toContain("You picked Agency, $79 a month.");
    expect(agency).toContain("Cancel any time from the billing page.");
  });

  it("tells a Fix-now buyer they see the counts before they pay", async () => {
    const fixnow = await page("/app/billing?plan=fixnow");
    expect(fixnow).toContain("You picked Fix-now, $19 once. Sign in with GitHub, then pick the repo: Breakdate shows what it can fix before you pay.");
    expect(fixnow).toContain("Pay once. No subscription.");
    expect(fixnow).not.toContain("The free plan watches up to 3 public repos.");
  });

  it("keeps the free-plan line when no paid plan was picked, and ignores unknown plans", async () => {
    for (const r of [undefined, "/app", "/app/billing?plan=gold", "https://evil.example/?plan=care"]) {
      const out = await page(r);
      expect(out).toContain("Use your GitHub account. New here? The same button creates your account.");
      expect(out).toContain("The free plan watches up to 3 public repos.");
      expect(out).not.toContain("You picked");
    }
  });
});
