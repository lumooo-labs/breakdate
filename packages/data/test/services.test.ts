import { describe, expect, it } from "vitest";
import { servicesEvents } from "../src/events/services.js";
import { validateEvents } from "../src/validate.js";

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const DASHES = /\u2014|\u2013/;

function isRealDate(s: string): boolean {
  if (!ISO.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

describe("servicesEvents", () => {
  it("is not empty and passes the shared validator", () => {
    expect(servicesEvents.length).toBeGreaterThan(0);
    expect(validateEvents(servicesEvents)).toEqual([]);
  });

  it("gives every event an exact, real ISO date in 2027", () => {
    for (const e of servicesEvents) {
      expect(isRealDate(e.date), e.id).toBe(true);
      expect(e.date.startsWith("2027-"), e.id).toBe(true);
      if (e.noticeDate) {
        expect(isRealDate(e.noticeDate), e.id).toBe(true);
        expect(e.noticeDate <= e.date, e.id).toBe(true);
      }
    }
  });

  it("never uses the model-retirement kind and never lists models", () => {
    for (const e of servicesEvents) {
      expect(e.kind, e.id).not.toBe("model-retirement");
      expect(["service-shutdown", "price-change", "free-tier-cut", "endpoint-retirement"]).toContain(e.kind);
      expect(e.models, e.id).toBeUndefined();
    }
  });

  it("uses ids of the form <provider>-YYYY-MM-DD-<slug> that match the event", () => {
    for (const e of servicesEvents) {
      expect(e.id.startsWith(`${e.provider}-${e.date}-`), e.id).toBe(true);
      expect(e.id.length).toBeGreaterThan(`${e.provider}-${e.date}-`.length);
    }
  });

  it("has no duplicate ids and is sorted by date", () => {
    const ids = servicesEvents.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    const dates = servicesEvents.map((e) => e.date);
    expect([...dates].sort()).toEqual(dates);
  });

  it("cites at least one https source read on a real date for every event", () => {
    for (const e of servicesEvents) {
      expect(e.sources.length, e.id).toBeGreaterThan(0);
      for (const s of e.sources) {
        expect(s.url.startsWith("https://"), e.id).toBe(true);
        expect(isRealDate(s.checkedOn), e.id).toBe(true);
        expect(s.title.length, e.id).toBeGreaterThan(0);
      }
    }
  });

  it("keeps user-facing text free of em and en dashes", () => {
    for (const e of servicesEvents) {
      const text = [e.title, e.summary, ...(e.alternatives ?? []).flatMap((a) => [a.name, a.note ?? ""])].join(" ");
      expect(DASHES.test(text), e.id).toBe(false);
    }
  });

  it("only offers alternatives on shutdowns, at most three, with https links", () => {
    for (const e of servicesEvents) {
      if (!e.alternatives) continue;
      expect(e.kind, e.id).toBe("service-shutdown");
      expect(e.alternatives.length, e.id).toBeGreaterThanOrEqual(1);
      expect(e.alternatives.length, e.id).toBeLessThanOrEqual(3);
      for (const a of e.alternatives) expect(a.url.startsWith("https://"), e.id).toBe(true);
    }
  });

  it("includes the Lemon Squeezy shutdown as an official event on 31 Mar 2027", () => {
    const ls = servicesEvents.find((e) => e.provider === "lemon-squeezy" && e.kind === "service-shutdown");
    expect(ls).toBeDefined();
    expect(ls?.confidence).toBe("official");
    expect(ls?.date).toBe("2027-03-31");
    expect(ls?.sources.some((s) => s.url.startsWith("https://docs.lemonsqueezy.com/"))).toBe(true);
  });
});

// Whole-token match for runtime IDs: "provided" must not match inside "provided.al2",
// and "java8" must not match inside "java8.al2". A sentence-ending period is allowed.
function mentions(text: string, id: string): boolean {
  const esc = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\w.])${esc}(?![\\w]|\\.\\w)`).test(text);
}

function byId(id: string) {
  const e = servicesEvents.find((x) => x.id === id);
  expect(e, id).toBeDefined();
  return e!;
}

describe("servicesEvents vendor details", () => {
  // https://docs.aws.amazon.com/lambda/latest/dg/runtime-support-policy.html and lambda-runtimes.html
  it("lists every Lambda runtime that loses updates on 31 Aug 2027, not only the 29 Jul ones", () => {
    const create = byId("aws-2027-07-29-lambda-block-create");
    const update = byId("aws-2027-08-31-lambda-block-update");
    const blockCreateOn29Jul = [
      "nodejs16.x", "nodejs22.x", "python3.8", "python3.11", "ruby3.2", "ruby3.3",
      "dotnet6", "dotnet8", "provided.al2", "java8.al2", "java11", "java17",
    ];
    // Create already blocked in 2024, update blocked on 31 Aug 2027.
    const alreadyBlockedCreate = ["java8", "go1.x", "provided", "ruby2.7", "nodejs14.x", "python3.7"];
    for (const id of blockCreateOn29Jul) expect(mentions(create.summary, id), id).toBe(true);
    for (const id of alreadyBlockedCreate) expect(mentions(create.summary, id), id).toBe(false);
    const updateOnly = blockCreateOn29Jul.filter((id) => id !== "nodejs16.x" && id !== "python3.8");
    for (const id of [...updateOnly, ...alreadyBlockedCreate]) expect(mentions(update.summary, id), id).toBe(true);
    expect(update.summary).not.toMatch(/same old runtimes/);
  });

  it("says Lambda updates keep working until 31 Aug 2027 after creates are blocked", () => {
    const create = byId("aws-2027-07-29-lambda-block-create");
    expect(create.summary).toContain("31 Aug 2027");
    expect(create.summary).not.toMatch(/new deploys/);
  });

  // https://developers.cloudflare.com/fundamentals/api/reference/deprecations/
  it("includes both 2027 Cloudflare end of life rows from the deprecations page", () => {
    for (const [id, date] of [
      ["cloudflare-2027-02-01-lb-monitor-legacy-tls", "2027-02-01"],
      ["cloudflare-2027-04-02-radar-top-browsers", "2027-04-02"],
    ] as const) {
      const e = byId(id);
      expect(e.date).toBe(date);
      expect(e.confidence).toBe("official");
      expect(e.sources.some((s) => s.url === "https://developers.cloudflare.com/fundamentals/api/reference/deprecations/")).toBe(true);
    }
  });

  // https://cloud.google.com/appengine/docs/standard/lifecycle/support-schedule (exact days only)
  it("has an App Engine deploy-block event for every exact 2027 end of support date", () => {
    const rows: [string, string][] = [
      ["2027-03-02", "go124"],
      ["2027-03-02", "go125"],
      ["2027-03-31", "ruby33"],
      ["2027-04-30", "nodejs22"],
      ["2027-10-24", "python311"],
      ["2027-12-31", "php83"],
    ];
    for (const [date, runtime] of rows) {
      const hit = servicesEvents.find(
        (e) => e.provider === "google-cloud" && e.date === date && mentions(e.summary, runtime),
      );
      expect(hit, `${runtime} on ${date}`).toBeDefined();
      expect(hit?.confidence).toBe("official");
    }
  });

  // https://help.heroku.com/NQNCQTEJ/heroku-22-end-of-life-faq
  it("warns that Heroku-22 builds fail more often from 1 Feb 2027", () => {
    const e = byId("heroku-2027-02-01-heroku-22-build-errors");
    expect(e.summary).toContain("1 Apr 2027");
    expect(byId("heroku-2027-05-01-heroku-22-builds").summary).toContain("1 Feb");
  });

  it("does not take Reddit's notice date from a news article", () => {
    expect(byId("reddit-2027-01-12-data-api-unregistered").noticeDate).toBeUndefined();
  });

  // https://developers.reddit.com/app-registration: only apps that have not registered lose access, and a wrapper
  // import or dependency does not show whether an app has registered.
  it("marks Reddit wrapper imports and dependencies as a change to check, and keeps the API host a break", () => {
    const rules = byId("reddit-2027-01-12-data-api-unregistered").detect ?? [];
    expect(rules.filter((r) => r.label?.startsWith("PRAW") || r.label?.startsWith("snoowrap")).every((r) => r.severity === "changes")).toBe(true);
    expect(rules.find((r) => r.label === "the Reddit Data API")?.severity).toBeUndefined();
  });

  it("only cites Opsgenie pages that give a shutdown date", () => {
    const e = byId("atlassian-2027-12-15-opsgenie");
    expect(e.sources.map((s) => s.url)).not.toContain(
      "https://support.atlassian.com/opsgenie/docs/learn-about-opsgenies-integrations/",
    );
    expect(e.sources.some((s) => s.url === "https://www.atlassian.com/software/opsgenie/migration")).toBe(true);
  });

  // https://github.com/actions/runner-images/issues/15456
  it("marks the macOS 15 dates as planned and names the xlarge move", () => {
    const e = byId("github-2027-11-29-macos-15");
    expect(`${e.title} ${e.summary}`).toMatch(/plan/);
    expect(e.summary).toContain("macos-26-xlarge");
  });

  it("tells CircleCI CLI v0 users to upgrade", () => {
    expect(byId("circleci-2027-01-01-graphql-unstable").summary).toMatch(/CLI to v1/);
  });
});
