// The paid offer on search pages: prices from lib/site.ts, founding price only from billing.
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { resetEnvCache } from "@/lib/env";
import { useTestDb } from "@/test/helpers/db";
import { LivePrivateRepoBox, PrivateRepoBox } from "./PrivateRepoBox";

const text = (m: string) =>
  m.replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");

function setCoupon(value: string | undefined) {
  if (value === undefined) delete process.env.STRIPE_COUPON_FOUNDING;
  else process.env.STRIPE_COUPON_FOUNDING = value;
  resetEnvCache();
}

afterEach(() => setCoupon(undefined));

describe("PrivateRepoBox where Breakdate can change the code", () => {
  const m = renderToStaticMarkup(PrivateRepoBox({ id: "offer", fixable: true, foundingLeft: null }));
  const t = text(m);

  it("offers Fix-now for a private repo: full scan, a pull request for the safe lines, written steps for the rest", () => {
    expect(t).toContain("No terminal, or a private repo?");
    expect(t).toContain(
      "If your code is in a private repo, Fix-now is $19 once: a full scan of the repo and a fix pull request for the lines Breakdate can change safely, with written steps for the rest.",
    );
    expect(t).toContain("Care is $29 a month for 10 projects");
  });

  it("answers the no-terminal reader with a public repo too: the free dashboard opens the same pull request", () => {
    // PLANS.free: "Dashboard with up to 3 public repos" and "Fix pull requests" (lib/site.ts).
    expect(t).toContain("For a public repo, the free dashboard opens the same pull request, for up to 3 repos.");
    expect(t.indexOf("For a public repo")).toBeGreaterThan(t.indexOf("If your code is in a private repo"));
  });

  it("says the buyer sees what Fix-now can change before paying", () => {
    expect(t).toContain("Access lasts 30 days. You see how many lines Breakdate can change before you pay.");
  });

  it("links to the plans on the pricing page and to the freelancer page", () => {
    expect(m).toContain('href="/pricing#plan-fixnow"');
    expect(m).toContain('href="/pricing#plan-care"');
    expect(m).toContain('href="/for-freelancers"');
  });

  it("is a plain section: no dialog, no pop-up, no script, no form", () => {
    expect(m).toMatch(/^<section/);
    expect(m).not.toMatch(/<dialog|role="dialog"|aria-modal|<script|<form/);
    expect(m).toContain('aria-labelledby="offer-title"');
    expect(m).toContain('id="offer-title"');
  });

  it("follows the copy rules", () => {
    expect(m).not.toMatch(/[\u2013\u2014]/);
    expect(m).not.toMatch(/\bundefined\b|\bNaN\b/);
  });
});

describe("PrivateRepoBox where Breakdate cannot change the code", () => {
  const m = renderToStaticMarkup(PrivateRepoBox({ id: "offer", fixable: false, subject: "phi-4", foundingLeft: null }));
  const t = text(m);

  it("does not sell Fix-now, and offers Care for private repos and client apps", () => {
    expect(t).not.toContain("Fix-now");
    expect(t).not.toContain("No terminal, or a private repo?");
    expect(t).toContain("Look after private repos or client apps?");
    expect(t).toContain("Care is $29 a month for 10 projects, private repos included.");
    expect(t).toContain("lists every line that uses phi-4 with a written step");
    expect(m).toContain('href="/pricing#plan-care"');
    expect(m).not.toContain('href="/pricing#plan-fixnow"');
  });

  it("works without a subject (error pages)", () => {
    const e = text(renderToStaticMarkup(PrivateRepoBox({ id: "offer", fixable: false, foundingLeft: null })));
    expect(e).toContain("lists every affected line with a written step");
  });
});

describe("the founding price", () => {
  it("shows only for a known number of seats above 0", () => {
    const at = (left: number | null) => text(renderToStaticMarkup(PrivateRepoBox({ id: "o", fixable: true, foundingLeft: left })));
    expect(at(12)).toContain("Founding price: the first 50 Care customers pay $19 a month for life. 12 of 50 seats left.");
    expect(at(0)).not.toContain("Founding");
    expect(at(null)).not.toContain("Founding");
    expect(text(renderToStaticMarkup(PrivateRepoBox({ id: "o", fixable: false, foundingLeft: 3 })))).toContain("3 of 50 seats left.");
  });

  describe("read live from billing", () => {
    useTestDb();

    it("appears when the founding coupon is set up and seats are left", async () => {
      setCoupon("breakdate-founding");
      const t = text(renderToStaticMarkup(await LivePrivateRepoBox({ id: "o", fixable: true })));
      expect(t).toContain("50 of 50 seats left.");
    });

    it("stays out when no coupon is set up", async () => {
      setCoupon(undefined);
      const t = text(renderToStaticMarkup(await LivePrivateRepoBox({ id: "o", fixable: true })));
      expect(t).not.toContain("Founding");
      expect(t).toContain("Fix-now is $19 once");
    });
  });

  it("stays out when the database cannot be read", async () => {
    // No useTestDb() in this block, so getDb() throws, as with a broken database.
    setCoupon("breakdate-founding");
    const t = text(renderToStaticMarkup(await LivePrivateRepoBox({ id: "o", fixable: true })));
    expect(t).not.toContain("Founding");
    expect(t).toContain("Care is $29 a month");
  });
});
