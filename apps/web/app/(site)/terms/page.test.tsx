// /terms in both states: legal details missing (draft banner, "not set" notice) and set.
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { resetEnvCache } from "@/lib/env";
import TermsPage, { metadata } from "./page";

const KEYS = ["LEGAL_ENTITY_NAME", "LEGAL_COUNTRY", "SUPPORT_EMAIL"] as const;

function setEnv(values: Partial<Record<(typeof KEYS)[number], string>>) {
  for (const k of KEYS) {
    const v = values[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  resetEnvCache();
}

afterEach(() => setEnv({}));

const render = () => renderToStaticMarkup(TermsPage());
const text = (m: string) =>
  m.replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const count = (hay: string, needle: string) => hay.split(needle).length - 1;

function clean(m: string) {
  expect(m).not.toMatch(/\bNaN\b|\bundefined\b|\[object Object\]/);
  expect(m).not.toMatch(/[\u2013\u2014]/);
}

describe("terms without legal details", () => {
  it("keep the draft banner and say the party and the law are not set yet", () => {
    setEnv({});
    const m = render();
    clean(m);
    const t = text(m);
    expect(t).toContain("Draft. The company name and country are not filled in yet.");
    expect(count(t, "Legal details not set yet.")).toBe(2);
    expect(t).not.toContain("governed by the laws of");
  });

  it("still count as not set when only one variable is there", () => {
    setEnv({ LEGAL_ENTITY_NAME: "Acme Test Co" });
    const t = text(render());
    expect(t).toContain("Draft. The company name and country are not filled in yet.");
    expect(t).not.toContain("Acme Test Co");
    expect(count(t, "Legal details not set yet.")).toBe(2);
  });
});

describe("terms with legal details", () => {
  it("name the party and the law, and drop the draft banner", () => {
    setEnv({ LEGAL_ENTITY_NAME: "Acme Test Co", LEGAL_COUNTRY: "Testland" });
    const m = render();
    clean(m);
    const t = text(m);
    expect(t).not.toContain("Draft. The company name and country are not filled in yet.");
    expect(t).not.toContain("Legal details not set yet.");
    expect(t).toContain("These terms are an agreement between you and Acme Test Co");
    expect(t).toContain("These terms are governed by the laws of Testland");
    expect(t).toContain("Adapted from the Basecamp open-source policies / CC BY 4.0");
  });
});

describe("terms content matches the product", () => {
  it("state plans, cancelling through Stripe and the refunds the pricing and licence-keys pages promise", () => {
    const t = text(render());
    expect(t).toContain("Cancel any time");
    expect(t).toContain("Manage billing");
    expect(t).toContain("Stripe's customer portal");
    expect(t).toContain("You keep the plan until the end of the period you paid for");
    expect(t).toContain("Fix-now is a one-time payment of $19 for one private repo for 30 days");
    expect(t).toContain("If you were charged by mistake, or Fix-now could not scan or fix your repo, ask within 30 days and we refund it in full.");
    expect(t).toContain("The $5 licence-keys reservation is refunded whenever you ask");
    expect(t).toContain("If fewer than 10 people reserve by 25 Jan 2027, everyone gets the $5 back without asking.");
  });

  it("state the code licences, the pull request rule and no AI training", () => {
    const m = render();
    const t = text(m);
    expect(t).toContain("MIT");
    expect(t).toContain("AGPL-3.0-only");
    expect(t).toContain("never pushes to your default branch");
    expect(t).toContain("We do not use your code or your data to train AI models");
    expect(t).toContain("Reported, check vendor");
    expect(m).toContain('href="/privacy"');
    expect(m).toContain('href="/pricing"');
  });

  it("credit the Basecamp policies under CC BY 4.0 at the end of the page", () => {
    const m = render();
    const t = text(m);
    expect(m).toContain('href="https://github.com/basecamp/policies"');
    expect(m).toContain('href="https://creativecommons.org/licenses/by/4.0/"');
    expect(t).toContain("Adapted from the Basecamp open-source policies / CC BY 4.0");
    expect(t.lastIndexOf("Adapted from")).toBeGreaterThan(t.indexOf("Contact"));
  });

  it("show the support email when it is set", () => {
    setEnv({ SUPPORT_EMAIL: "support@example.test" });
    expect(render()).toContain('href="mailto:support@example.test"');
  });

  it("do not call themselves a draft in the search description", () => {
    expect(String(metadata.description)).not.toMatch(/draft/i);
  });
});
