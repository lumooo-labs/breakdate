import { afterEach, describe, expect, it, vi } from "vitest";
import { absoluteUrl, formatPlanPrice, FOUNDING, PLANS, RESERVATION, SITE, siteUrl } from "./site";

afterEach(() => vi.unstubAllEnvs());

describe("prices", () => {
  it("match the decided plans", () => {
    expect([PLANS.free.priceUsd, PLANS.care.priceUsd, PLANS.agency.priceUsd, PLANS.fixnow.priceUsd]).toEqual([0, 29, 79, 19]);
    expect([PLANS.free.projects, PLANS.care.projects, PLANS.agency.projects, PLANS.fixnow.projects]).toEqual([3, 10, 50, 1]);
    expect(PLANS.free.privateRepos).toBe(false);
    expect(PLANS.care.clientReports).toBe("branded");
    expect(PLANS.agency.clientReports).toBe("white-label");
    expect(PLANS.fixnow.days).toBe(30);
    expect(FOUNDING).toMatchObject({ plan: "care", priceUsd: 19, seats: 50, forLife: true });
    expect(RESERVATION).toMatchObject({ priceUsd: 5, refundable: true });
  });

  it("formats prices", () => {
    expect(formatPlanPrice(PLANS.care)).toBe("$29/month");
    expect(formatPlanPrice(PLANS.fixnow)).toBe("$19 once");
    expect(formatPlanPrice(PLANS.free)).toBe("Free");
  });
});

describe("site URL", () => {
  it("reads NEXT_PUBLIC_SITE_URL and drops the trailing slash", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://example.test/");
    expect(siteUrl()).toBe("https://example.test");
    expect(absoluteUrl("check")).toBe("https://example.test/check");
  });

  it("falls back to the production domain, or localhost under next dev", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
    expect(siteUrl()).toBe("https://breakdate.dev");
    vi.stubEnv("NODE_ENV", "development");
    expect(siteUrl()).toBe("http://localhost:3000");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "not a url");
    expect(siteUrl()).toBe("http://localhost:3000");
  });

  it("names the maker and the repo", () => {
    expect(SITE.maker).toBe("Lumooo Labs");
    expect(SITE.repoUrl).toBe("https://github.com/lumooo-labs/breakdate");
  });
});
