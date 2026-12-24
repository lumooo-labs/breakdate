// Render tests for the public pages: real data, the clock fixed at 22 Dec 2026 (UTC).
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import Home from "@/app/(site)/page";
import CalendarPage from "@/app/(site)/calendar/page";
import ModelsIndex from "@/app/(site)/models/page";
import ModelPage, { dynamic as modelDynamic, generateMetadata as modelMetadata } from "@/app/(site)/models/[id]/page";
import ErrorsIndex from "@/app/(site)/errors/page";
import ModelNotFoundPage, { dynamic as mnfDynamic } from "@/app/(site)/errors/model-not-found/page";
import ErrorSlugPage, { dynamic as errorDynamic } from "@/app/(site)/errors/[slug]/page";
import PricingPage from "@/app/(site)/pricing/page";
import LicenceKeysPage from "@/app/(site)/licence-keys/page";
import FreelancersPage from "@/app/(site)/for-freelancers/page";
import FaqPage from "@/app/(site)/faq/page";
import PrivacyPage from "@/app/(site)/privacy/page";
import TermsPage from "@/app/(site)/terms/page";
import { SUBSCRIBE_ENDPOINT } from "@/components/alerts/WatchForm";
import { PlanCards } from "@/components/public/PlanCards";
import { resetEnvCache } from "@/lib/env";
import { ERROR_PAGES } from "@/lib/public/errors";
import { modelPages, primaryEvent } from "@/lib/public/slugs";
import { useTestDb } from "@/test/helpers/db";

const NOON = new Date("2026-12-22T12:00:00Z");

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOON);
});
afterAll(() => vi.useRealTimers());

const ENV_KEYS = ["RESEND_API_KEY", "EMAIL_FROM", "STRIPE_COUPON_FOUNDING", "SUPPORT_EMAIL", "LEGAL_ENTITY_NAME", "LEGAL_COUNTRY"] as const;
type EnvKey = (typeof ENV_KEYS)[number];

function setEnv(values: Partial<Record<EnvKey, string>>) {
  for (const k of ENV_KEYS) {
    const v = values[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  resetEnvCache();
}

const EMAIL_ON = { RESEND_API_KEY: "re_test_key_not_real", EMAIL_FROM: "Breakdate <alerts@example.test>" };

afterEach(() => setEnv({}));

const html = (el: ReactElement) => renderToStaticMarkup(el);
const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");

function clean(markup: string) {
  expect(markup).not.toMatch(/\bNaN\b|\bundefined\b|\[object Object\]/);
  expect(markup).not.toMatch(/[\u2013\u2014]/);
}

describe("landing", () => {
  it("leads with the headline, the days left, the checker and the next dates", () => {
    setEnv(EMAIL_ON);
    const m = html(Home());
    clean(m);
    const t = text(m);
    expect(t).toContain("Know your break date. Fix it first.");
    expect(t).toContain("OpenAI shuts down gpt-4o, gpt-4o-mini, gpt-4.1 and gpt-4.1-mini on 14 Jan 2027 . That is 23 days from today.");
    expect(m).toContain('action="/check"');
    expect(m).toContain(`action="${SUBSCRIBE_ENDPOINT}"`);
    expect(t).toContain("npx breakdate check");
    expect(t).toContain("lumooo-labs/breakdate-action@v0");
    expect(t).toContain("Next break dates");
    expect(m).toContain('href="/models/gpt-4o"');
    expect(m).toContain('href="/alerts"');
    expect(t).toContain("$29");
  });

  it("says the checker shows the safe fix, not that it fixes anything", () => {
    const t = text(html(Home()));
    expect(t).toContain("with the date, and shows the safe fix.");
    expect(t).not.toContain("with the date, and fixes the safe cases");
  });

  it("does not promise the founding price before billing confirms it (the count streams in)", () => {
    // The Suspense fallback renders here: the plans without the founding line.
    const t = text(html(Home()));
    expect(t).not.toContain("Founding price");
  });

  it("leaves the email form out when email is not switched on", () => {
    setEnv({});
    const m = html(Home());
    expect(m).not.toContain(`action="${SUBSCRIBE_ENDPOINT}"`);
  });

  it("does not describe dashboard email alerts", () => {
    expect(text(html(Home()))).not.toContain("emails you before each date and prepares");
  });
});

describe("plan cards", () => {
  const plans = (left: number | null) => text(html(PlanCards({ foundingLeft: left })));

  it("show the founding price only for a known count above 0", () => {
    expect(plans(12)).toContain("Founding price: $19 a month for life for the first 50 customers. 12 of 50 seats left.");
    expect(plans(0)).not.toContain("Founding price");
    expect(plans(null)).not.toContain("Founding price");
  });

  it("compare Fix-now with founding Care while seats last", () => {
    expect(plans(12)).toContain("For the same $19, a month of founding Care covers 10 projects instead of 1");
    expect(plans(0)).not.toContain("founding Care");
    expect(plans(null)).not.toContain("founding Care");
  });

  it("say a project is one repo", () => {
    expect(plans(null)).toContain("A project is one repo.");
  });

  it("send Fix-now to the free counts-only check before Stripe, with the price still on the button", () => {
    const m = html(PlanCards({ foundingLeft: null }));
    const t = text(m);
    expect(m).not.toContain('name="plan" value="fixnow"');
    expect(m).toContain('href="/app/billing?plan=fixnow"');
    expect(t).toContain("Buy Fix-now for $19");
    expect(t).toContain(
      "See what it can fix first, free. Install the app on the repo and Breakdate shows how many lines it can change safely. Pay $19 only if you want the pull request.",
    );
    expect(t).toContain("If Fix-now cannot scan or fix your repo, ask within 30 days for a full refund.");
    // Care and Agency still start checkout straight away.
    expect(m).toContain('name="plan" value="care"');
    expect(m).toContain('name="plan" value="agency"');
  });

  it("say each paid plan is one GitHub login", () => {
    expect(plans(null).match(/One GitHub login per plan\./g)).toHaveLength(2);
  });
});

describe("calendar", () => {
  it("groups by month, filters by provider and links the feeds and alerts", async () => {
    const m = html(await CalendarPage({ searchParams: Promise.resolve({ provider: "openai" }) }));
    clean(m);
    const t = text(m);
    expect(t).toContain("Upcoming: OpenAI");
    expect(t).toContain("January 2027");
    expect(t).toContain("OpenAI shuts down gpt-4o");
    expect(t).not.toContain("Azure OpenAI retires gpt-4o version 2024-05-13");
    expect(t).toContain("Recently switched off");
    expect(m).toContain('href="/calendar.ics"');
    expect(m).toContain('href="/feed.xml"');
    expect(m).toContain('href="/alerts"');
    expect(m).toContain('id="openai-2027-01-14-gpt-4o"');
  });

  it("labels tracker dates and shows an empty state for impossible filters", async () => {
    const all = text(html(await CalendarPage({ searchParams: Promise.resolve({}) })));
    expect(all).toContain("Reported, check vendor");
    const none = text(html(await CalendarPage({ searchParams: Promise.resolve({ provider: "lemon-squeezy", kind: "model-retirement" }) })));
    expect(none).toContain("No upcoming dates match these filters");
  });
});

describe("model pages", () => {
  it("exist for every model ID and render per request", async () => {
    expect(modelPages().length).toBeGreaterThan(400);
    expect(modelPages().map((p) => p.slug)).toContain("gpt-4o");
    expect(modelDynamic).toBe("force-dynamic");
    await expect(ModelPage({ params: Promise.resolve({ id: "not-a-model" }) })).rejects.toThrow();
  });

  it("show the date, the luna fix with before and after code, the fine-tune note and sources", async () => {
    const m = html(await ModelPage({ params: Promise.resolve({ id: "gpt-4o" }) }));
    clean(m);
    const t = text(m);
    expect(t).toContain("gpt-4o shutdown date");
    expect(t).toContain("14 Jan 2027");
    expect(t).toContain("23 days left");
    expect(t).toContain("Python, Chat Completions");
    expect(t).toContain("JavaScript, Responses");
    expect(t).toContain('reasoning_effort="none"');
    expect(t).toContain('reasoning: { effort: "none" }');
    expect(t).toContain("Fine-tunes of gpt-4o");
    expect(t).toContain("Other dates for gpt-4o");
    expect(t).toContain("Azure OpenAI");
    expect(m).toContain('href="https://developers.openai.com/api/docs/deprecations"');
    expect(m).toContain('action="/check"');
  });

  it("count days from the request's UTC day, so the HTML is right just after midnight", async () => {
    try {
      vi.setSystemTime(new Date("2026-12-21T23:59:00Z"));
      expect(text(html(await ModelPage({ params: Promise.resolve({ id: "gpt-4o-mini" }) })))).toContain("24 days left");
      expect((await modelMetadata({ params: Promise.resolve({ id: "gpt-4o-mini" }) })).title).toBe("gpt-4o-mini shutdown date: 14 Jan 2027 (OpenAI)");
      vi.setSystemTime(new Date("2026-12-22T00:00:30Z"));
      expect(text(html(await ModelPage({ params: Promise.resolve({ id: "gpt-4o-mini" }) })))).toContain("23 days left");
      vi.setSystemTime(new Date("2027-01-15T00:00:30Z"));
      const after = text(html(await ModelPage({ params: Promise.resolve({ id: "gpt-4o-mini" }) })));
      expect(after).toContain("gpt-4o-mini was shut down");
      expect(String((await modelMetadata({ params: Promise.resolve({ id: "gpt-4o-mini" }) })).title)).toContain("was shut down on 14 Jan 2027");
    } finally {
      vi.setSystemTime(NOON);
    }
  });

  it("offer Fix-now and the Switch List where Breakdate can fix the code", async () => {
    setEnv(EMAIL_ON);
    const m = html(await ModelPage({ params: Promise.resolve({ id: "gpt-4o-mini" }) }));
    clean(m);
    const t = text(m);
    expect(t).toContain("No terminal, or a private repo?");
    expect(t).toContain("Fix-now is $19 once");
    expect(m).toContain('href="/for-freelancers"');
    expect(t).toContain("Get the weekly Switch List, or watch a public repo");
    expect(m).toContain(`action="${SUBSCRIBE_ENDPOINT}"`);
  });

  it("send Azure models to the deployment, not a code edit, and do not sell Fix-now there", async () => {
    setEnv(EMAIL_ON);
    const t = text(html(await ModelPage({ params: Promise.resolve({ id: "phi-4" }) })));
    expect(t).toContain("deployment name");
    expect(t).not.toContain("Python, Chat Completions");
    expect(t).not.toContain("No terminal, or a private repo?");
    expect(t).toContain("Get the weekly Switch List, or watch a public repo");
  });

  it("leave the email form out when email is not switched on", async () => {
    const m = html(await ModelPage({ params: Promise.resolve({ id: "gpt-4o" }) }));
    expect(m).not.toContain(`action="${SUBSCRIBE_ENDPOINT}"`);
  });

  it("have search titles", async () => {
    const meta = await modelMetadata({ params: Promise.resolve({ id: "gpt-4o" }) });
    expect(meta.title).toBe("gpt-4o shutdown date: 14 Jan 2027 (OpenAI)");
    expect(String(meta.description)).toContain("gpt-6-luna");
    const past = await modelMetadata({ params: Promise.resolve({ id: "o3" }) });
    expect(String(past.title)).toContain("was shut down on");
  });

  it("label reported dates in the search title, the description and next to the big date", async () => {
    const tracker = modelPages().filter((p) => primaryEvent(p.events, "2026-12-22")?.confidence === "tracker");
    expect(tracker.length).toBeGreaterThan(0);
    for (const p of tracker) {
      const meta = await modelMetadata({ params: Promise.resolve({ id: p.slug }) });
      expect(String(meta.title)).toContain("reported, check vendor");
      expect(String(meta.description)).toMatch(/^Reported, check vendor: a community list says /);
    }
    const first = tracker[0]!;
    const t = text(html(await ModelPage({ params: Promise.resolve({ id: first.slug }) })));
    expect(t).toMatch(/Reported: .* (retires|shuts) it down on|Reported: .* retires it on/);
    expect(t).toContain("Reported, check vendor");
  });

  it("has an index", () => {
    const t = text(html(ModelsIndex()));
    expect(t).toContain("AI model shutdown dates");
    expect(t).toContain("Coming up");
    expect(t).toContain("Already shut down");
  });
});

describe("error pages", () => {
  it("model-not-found checks the ID first, cites OpenAI and offers Fix-now", () => {
    setEnv(EMAIL_ON);
    const m = html(ModelNotFoundPage());
    clean(m);
    const t = text(m);
    expect(t).toContain("model_not_found");
    expect(t).toContain("does not confirm retirement");
    expect(t.indexOf("Check the model ID")).toBeLessThan(t.indexOf("Check whether the model was shut down"));
    expect(m).toContain('href="https://developers.openai.com/api/docs/guides/error-codes"');
    expect(t).toContain("No terminal, or a private repo?");
    expect(m).toContain(`action="${SUBSCRIBE_ENDPOINT}"`);
  });

  it("model-not-found names the models shut down last and the next dates under the lead, from the data", () => {
    const t = text(html(ModelNotFoundPage()));
    expect(t).toContain(
      "Shut down on 11 Dec 2026: gpt-5, gpt-5-mini, gpt-5-nano, gpt-5-pro, o3 and o3-pro. If your code names one of these, check that first.",
    );
    expect(t).toContain("Next: gpt-4o-mini-tts, tts-1 and tts-1-hd on 6 Jan 2027, then gpt-4o, gpt-4o-mini, gpt-4.1 and gpt-4.1-mini on 14 Jan 2027.");
    expect(t.indexOf("Shut down on 11 Dec 2026")).toBeLessThan(t.indexOf("What you see"));
    const fix = t.slice(t.indexOf("Fix it"), t.indexOf("dates to check against"));
    expect(fix).toContain("For other retired models, such as the ones under Recently shut down below, open the model's page for the replacement OpenAI lists.");
    expect(fix).toContain("Those moves are not a simple name change, so Breakdate lists them as written steps.");
  });

  it("label every listed date with its confidence", () => {
    const t = text(html(ModelNotFoundPage()));
    const dates = t.slice(t.indexOf("dates to check against"), t.indexOf("Every OpenAI date"));
    expect(dates).toContain("Official");
  });

  it("other error pages render per request, and only OpenAI model pages sell Fix-now", async () => {
    expect([modelDynamic, mnfDynamic, errorDynamic]).toEqual(["force-dynamic", "force-dynamic", "force-dynamic"]);
    for (const p of ERROR_PAGES.filter((x) => x.slug !== "model-not-found")) {
      const m = html(await ErrorSlugPage({ params: Promise.resolve({ slug: p.slug }) }));
      clean(m);
      expect(m).toContain("Sources");
      expect(text(m).includes("No terminal, or a private repo?")).toBe(Boolean(p.fixNow));
    }
    expect(text(html(ErrorsIndex()))).toContain("410 Gone");
    await expect(ErrorSlugPage({ params: Promise.resolve({ slug: "model-not-found" }) })).rejects.toThrow();
  });
});

describe("pricing and reservations", () => {
  useTestDb();

  it("shows the plans exactly, with checkout forms and founding seats when the coupon is set up", async () => {
    setEnv({ STRIPE_COUPON_FOUNDING: "breakdate-founding" });
    const m = html(await PricingPage());
    clean(m);
    const t = text(m);
    for (const s of ["$0", "$29", "$79", "$19", "50 of 50 seats left", "Cancel any time", "Founding price"]) expect(t).toContain(s);
    expect(m).toContain('action="/api/billing/checkout"');
    for (const plan of ["care", "agency"]) expect(m).toContain(`name="plan" value="${plan}"`);
    // Fix-now goes through the free counts-only check first, then checkout.
    expect(m).toContain('href="/app/billing?plan=fixnow"');
  });

  it("prints no server setup text when the support email is missing, and the address when it is set", async () => {
    setEnv({});
    const off = text(html(await PricingPage()));
    expect(off).not.toContain("not set up on this server");
    expect(off).not.toContain("Billing questions go to the support email");
    setEnv({ SUPPORT_EMAIL: "support@example.test" });
    expect(html(await PricingPage())).toContain('href="mailto:support@example.test"');
  });

  it("answers whether a team can share one plan, and keeps the founding line out of the FAQ unless seats are on offer", async () => {
    setEnv({});
    const t = text(html(await PricingPage()));
    expect(t).toContain("Can my team share one plan?");
    expect(t).toContain("No. Each plan belongs to the one GitHub account that bought it.");
    expect(t).not.toContain("While founding seats last");
    setEnv({ STRIPE_COUPON_FOUNDING: "breakdate-founding" });
    expect(text(html(await PricingPage()))).toContain("While founding seats last");
  });

  it("hides the founding price when no coupon is set up", async () => {
    setEnv({});
    const t = text(html(await PricingPage()));
    expect(t).not.toContain("Founding price");
    expect(t).not.toContain("seats left");
  });

  it("keeps the weekly scan and email alerts apart, and says alerts are for public repos", async () => {
    const m = html(await PricingPage());
    const t = text(m);
    expect(t).not.toContain("Weekly scan and email alerts");
    expect(t).toContain("Weekly scan in the dashboard");
    expect(t).toContain("Email alerts for public repos");
    expect(t).toContain("private repos included while a plan or Fix-now pass covers them");
    expect(m).toContain('href="/alerts"');
    expect(t).toContain("A project is one repo.");
  });

  it("licence keys: the promise, the button and the real reservation count", async () => {
    const m = html(await LicenceKeysPage({ searchParams: Promise.resolve({}) }));
    clean(m);
    const t = text(m);
    expect(t).toContain("31 Mar 2027");
    expect(t).toContain("We build it only if 10 people reserve by 25 Jan 2027.");
    expect(t).toContain("If fewer than 10 do, we refund everyone the $5. You do not need to ask.");
    expect(t).not.toContain("1 Feb 2027");
    expect(m).toContain('action="/api/billing/reserve"');
    expect(t).toContain("0 of 10 reserved so far.");
  });

  it("licence keys: results from checkout show inline, and unknown codes show nothing", async () => {
    const ok = text(html(await LicenceKeysPage({ searchParams: Promise.resolve({ reserved: "1" }) })));
    expect(ok).toContain("Thank you for reserving.");
    expect(ok).not.toContain("1 Feb 2027");
    const bad = html(await LicenceKeysPage({ searchParams: Promise.resolve({ error: "rate-limited" }) }));
    expect(bad).toContain('role="alert"');
    expect(text(bad)).toContain("Too many tries.");
    const junk = html(await LicenceKeysPage({ searchParams: Promise.resolve({ error: "<script>alert(1)</script>" }) }));
    expect(junk).not.toContain('role="alert"');
    expect(junk).not.toContain("<script>alert");
  });

  it("for freelancers: the next date, a repo form and a Care button right under the hero", async () => {
    setEnv({});
    const m = html(await FreelancersPage());
    clean(m);
    const t = text(m);
    expect(t).toContain(
      "Next big date: OpenAI shuts down gpt-4o, gpt-4o-mini, gpt-4.1 and gpt-4.1-mini on 14 Jan 2027, 23 days from today. Check a client repo now, free.",
    );
    const next = m.indexOf("Next big date");
    expect(next).toBeLessThan(m.indexOf('id="problem"'));
    expect(m.indexOf('action="/check"')).toBeGreaterThan(next);
    expect(m.indexOf('action="/check"')).toBeLessThan(m.indexOf('id="problem"'));
    expect(t).toContain("Check repo");
    expect(t).toContain("Start Care, $29 a month");
  });

  it("for freelancers: the Care button under the hero names the founding price while seats are left", async () => {
    setEnv({ STRIPE_COUPON_FOUNDING: "breakdate-founding" });
    const t = text(html(await FreelancersPage()));
    expect(t).toContain("Start Care, $19 a month for life");
    expect(t).not.toContain("Start Care, $29 a month");
  });

  it("for freelancers: the problem, the client email, the plans and the one-repo rule", async () => {
    setEnv({ STRIPE_COUPON_FOUNDING: "breakdate-founding" });
    const m = html(await FreelancersPage());
    clean(m);
    const t = text(m);
    expect(t).toContain("official model shutdowns in the next 12 months");
    expect(t).toContain("OpenAI shuts that model down on 14 January 2027");
    expect(t).toContain("A project is one repo.");
    expect(t).toContain("50 of 50 seats left");
    expect(m).toContain('value="care"');
    expect(m).toContain('value="agency"');
  });
});

describe("faq and legal drafts", () => {
  beforeEach(() => setEnv({}));

  it("faq has structured data, the draft notice and the support email", () => {
    setEnv({ SUPPORT_EMAIL: "support@example.test" });
    const m = html(FaqPage());
    clean(m);
    expect(m).toContain('type="application/ld+json"');
    expect(m).toContain("FAQPage");
    const t = text(m);
    expect(t).toContain("Draft. The company name and country are not filled in yet.");
    expect(m).toContain('href="mailto:support@example.test"');
    expect(t).toContain("short fix preview");
    expect(t).not.toContain("It does not keep your code");
    expect(t).toContain("Can my team share one plan?");
  });

  it("faq gives the founding sentence only when the founding coupon is set up", () => {
    expect(text(html(FaqPage()))).not.toContain("While founding seats last");
    setEnv({ STRIPE_COUPON_FOUNDING: "breakdate-founding" });
    expect(text(html(FaqPage()))).toContain("While founding seats last");
  });

  it("faq drops the draft notice once both legal details are set, and still says its answers are summaries", () => {
    setEnv({ LEGAL_ENTITY_NAME: "Acme Test Co", LEGAL_COUNTRY: "Testland" });
    const t = text(html(FaqPage()));
    expect(t).not.toContain("Draft");
    expect(t).toContain("The billing and privacy answers are summaries.");
  });

  it("faq prints no server setup text and promises no support email when it is missing", () => {
    const t = text(html(FaqPage()));
    expect(t).not.toContain("not set up on this server");
    expect(t).not.toContain("use the support email");
    expect(t).not.toContain("go to the support email");
  });

  it("privacy and terms are marked as drafts and match what the code does", () => {
    const p = text(html(PrivacyPage()));
    expect(p).toContain("Draft. The company name and country are not filled in yet.");
    expect(p).toContain("We never store your IP address");
    expect(p).toContain("no third-party analytics");
    expect(p).toContain("30 days");
    expect(p).toContain("10 minutes");
    const t = text(html(TermsPage()));
    expect(t).toContain("Draft. The company name and country are not filled in yet.");
    expect(t).toContain("Cancel any time");
  });

  it("privacy says the checker keeps a fix preview, not that it keeps no code", () => {
    const p = text(html(PrivacyPage()));
    expect(p).toContain("a short fix preview (the lines it would change, with a few lines around each)");
    expect(p).toContain("It does not keep a copy of the repo.");
    expect(p).not.toContain("It does not keep your code");
  });

  it("privacy describes what alerts keep, for how long, and who handles the data", () => {
    const p = text(html(PrivacyPage()));
    expect(p).toContain("do-not-email list");
    expect(p).toContain("Addresses that never confirm are deleted after 30 days.");
    expect(p).toContain("400 days (about 13 months)");
    expect(p).toContain("no tracking pixels and no tracked links");
    for (const name of ["Railway", "Neon", "Resend", "Stripe", "GitHub"]) expect(p).toContain(name);
    expect(p).not.toContain("alert sign-ups until you unsubscribe. You can ask");
  });
});

describe("billing numbers when the database is unreachable", () => {
  it("leave the counts and the founding price out instead of guessing", async () => {
    // No useTestDb() here, so getDb() throws, as it would with a broken database.
    setEnv({ STRIPE_COUPON_FOUNDING: "breakdate-founding" });
    const pricing = text(html(await PricingPage()));
    expect(pricing).not.toMatch(/seats left/);
    expect(pricing).not.toContain("Founding price");
    const freelancers = text(html(await FreelancersPage()));
    expect(freelancers).not.toMatch(/seats left|for life/);
    const keys = text(html(await LicenceKeysPage({ searchParams: Promise.resolve({}) })));
    expect(keys).not.toContain("reserved so far");
  });
});
