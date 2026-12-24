import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildDigest } from "@/lib/alerts/digest";
import { clearTestEnv, setTestEnv } from "@/lib/alerts/test-utils";
import type { AlertGroup } from "@/lib/alerts/scan-summary";
import { capNoticeEmail } from "./cap-notice";
import { confirmEmail } from "./confirm";
import { digestEmail, digestSubject } from "./digest";
import { escapeHtml, httpUrl, renderEmail } from "./render";
import { repoAlertEmail, type RepoAlertInput } from "./repo-alert";

const DASHES = /[\u2012\u2013\u2014\u2015]/;
const HYPE = /\b(revolutionary|seamless|supercharge|game-changer|unlock|effortless|blazing|cutting-edge|leverage)\b/i;
const UNSUB = "http://localhost:3000/alerts/unsubscribe?token=tok";

const groups: AlertGroup[] = [
  {
    eventId: "openai-2027-01-14-gpt-4o",
    date: "2027-01-14",
    daysLeft: 23,
    title: "OpenAI shuts down gpt-4o",
    confidence: "official",
    sourceUrl: "https://developers.openai.com/api/docs/deprecations",
    lines: 3,
  },
  {
    eventId: "x-2027-02-01",
    date: "2027-02-01",
    daysLeft: 41,
    title: "Reported: Example retires <b>model</b>",
    confidence: "tracker",
    sourceUrl: "javascript:alert(1)",
    lines: 1,
  },
];

const base: RepoAlertInput = {
  repo: "acme/app",
  today: "2026-12-22",
  reason: "countdown",
  earliest: { date: "2027-01-14", daysLeft: 23, lines: 3 },
  groups,
  checkedOn: "2026-12-20",
  commitSha: "0123456789abcdef",
  checkUrl: "http://localhost:3000/check?repo=acme/app",
  unsubscribeUrl: UNSUB,
};

function expectClean(text: string) {
  expect(text).not.toMatch(DASHES);
  expect(text).not.toMatch(HYPE);
}

beforeEach(() => setTestEnv());
afterEach(() => clearTestEnv());

describe("render helpers", () => {
  it("escapes HTML and only links http(s)", () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
    expect(httpUrl("javascript:alert(1)")).toBeUndefined();
    expect(httpUrl("https://example.com/a")).toBe("https://example.com/a");
    const r = renderEmail({ subject: "S", blocks: [{ kind: "p", parts: [{ text: "bad", href: "javascript:alert(1)" }, "<script>"] }] });
    expect(r.html).not.toContain("javascript:");
    expect(r.html).toContain("&lt;script&gt;");
  });
});

describe("capNoticeEmail", () => {
  it("gives the owner counts and what to do, with no addresses", () => {
    const m = capNoticeEmail({ window: "hour", limit: 100 });
    expect(m.subject).toBe("Breakdate sign-ups paused: 100 confirm emails in the last hour");
    expect(m.text).toContain("CONFIRM_CAP_PER_HOUR");
    expect(m.text).not.toContain("@");
    expectClean(m.text);
    expectClean(m.html);
    expect(capNoticeEmail({ window: "day", limit: 500 }).text).toContain("CONFIRM_CAP_PER_DAY");
  });
});

describe("confirmEmail", () => {
  it("lists what was asked for and carries the confirm link in both versions", () => {
    const m = confirmEmail({ confirmUrl: "http://localhost:3000/alerts/confirm?token=abc", repos: ["acme/app"], general: true, validDays: 7 });
    expect(m.subject).toBe("Confirm your Breakdate alerts");
    for (const body of [m.text, m.html]) {
      expect(body).toContain("http://localhost:3000/alerts/confirm?token=abc");
      expect(body).toContain("acme/app");
      expect(body).toContain("The Switch List");
      expect(body).toContain("7 days");
      expect(body).toContain("free for up to 3 public repos");
      expectClean(body);
    }
  });
});

describe("repoAlertEmail", () => {
  it("says when it breaks, what breaks with sources and confidence, how to fix, and how to stop", () => {
    const m = repoAlertEmail(base);
    expect(m.subject).toBe("acme/app breaks in 23 days (14 Jan 2027)");
    expect(m.text).toContain("3 lines in acme/app stop working on 14 Jan 2027. That is 23 days from today.");
    expect(m.text).toContain("14 Jan 2027 (23 days left): OpenAI shuts down gpt-4o. 3 lines. Official. Source (https://developers.openai.com/api/docs/deprecations)");
    expect(m.text).toContain("Reported, check vendor.");
    expect(m.text).toContain("npx breakdate fix");
    expect(m.text).toContain("commit 0123456");
    expect(m.text).toContain(`Stop alerts for acme/app (${UNSUB})`);
    expect(m.text).toContain("http://localhost:3000/pricing");
    expect(m.text).toContain("acme/app breaks on 14 Jan 2027\n===");
    expect(m.text).toContain("made by Lumooo Labs. http://localhost:3000\n");
    expect(m.html).toContain("&lt;b&gt;model&lt;/b&gt;");
    expect(m.html).not.toContain("javascript:");
    expectClean(m.text);
    expectClean(m.html);
  });

  it("labels a reported earliest date in the subject, heading, body and preheader", () => {
    const tracker = groups.map((g) => ({ ...g, confidence: "tracker" as const }));
    const m = repoAlertEmail({ ...base, groups: tracker, earliest: { date: "2027-01-14", daysLeft: 23, lines: 3, confidence: "tracker" } });
    expect(m.subject).toBe("acme/app breaks in 23 days (14 Jan 2027, reported, check vendor)");
    expect(m.text).toContain("acme/app breaks on 14 Jan 2027 (reported, check vendor)\n===");
    expect(m.text).toContain("This date is reported, not announced by the vendor.");
    expect(m.html).toContain("3 lines stop working on 14 Jan 2027 (reported, check vendor).");
    expectClean(m.text);
    expectClean(m.html);
    // Worked out from the groups when the caller leaves confidence out.
    expect(repoAlertEmail({ ...base, groups: tracker }).subject).toBe("acme/app breaks in 23 days (14 Jan 2027, reported, check vendor)");
    // Official dates stay as they are.
    const official = repoAlertEmail({ ...base, earliest: { ...base.earliest!, confidence: "official" } });
    expect(official.subject).toBe("acme/app breaks in 23 days (14 Jan 2027)");
    expect(official.text).not.toContain("This date is reported");
  });

  it("words the last two days and new findings plainly", () => {
    expect(repoAlertEmail({ ...base, earliest: { date: "2027-01-14", daysLeft: 1, lines: 3 } }).subject).toBe("acme/app breaks tomorrow (14 Jan 2027)");
    expect(repoAlertEmail({ ...base, earliest: { date: "2027-01-14", daysLeft: 0, lines: 3 } }).subject).toBe("acme/app breaks today (14 Jan 2027)");
    const n = repoAlertEmail({ ...base, reason: "new-findings", earliest: undefined, newLines: 2 });
    expect(n.subject).toBe("New breaking lines in acme/app");
    expect(n.text).toContain("found 2 new lines that will stop working");
    const both = repoAlertEmail({ ...base, newLines: 1 });
    expect(both.text).toContain("The latest check also found 1 new breaking line.");
  });
});

describe("digestEmail", () => {
  it("labels a reported first date in the preheader", () => {
    const entry = { date: "2027-01-05", daysLeft: 14, label: "Example retires a model", provider: "example", confidence: "tracker" as const, events: 1 };
    const digest = {
      today: "2026-12-22",
      weekOf: "2026-12-21",
      dataAsOf: "2026-12-20",
      openai: [],
      sections: [{ id: "next-30" as const, title: "In 8 to 30 days", entries: [entry], total: 1 }],
      next30: 1,
    };
    expect(digestEmail(digest, UNSUB).html).toContain("Next: 5 Jan 2027, 14 days left, reported, check vendor. Example retires a model.");
    const official = digestEmail({ ...digest, sections: [{ ...digest.sections[0]!, entries: [{ ...entry, confidence: "official" }] }] }, UNSUB);
    expect(official.html).toContain("Next: 5 Jan 2027, 14 days left. Example retires a model.");
  });

  it("builds the weekly email from the dataset with sources on every date", () => {
    const d = buildDigest("2026-12-22");
    const m = digestEmail(d, UNSUB);
    expect(m.subject).toBe(digestSubject(d));
    expect(m.subject).toMatch(/^The Switch List, week of 21 Dec 2026: \d+ changes? in the next 30 days$/);
    expect(m.text).toContain("Next OpenAI dates\n=================");
    expect(m.text).toMatch(/\nNext 7 days: \d+ entr(y|ies)\n=+\n/);
    expect(m.text).toMatch(/\nIn 8 to 30 days: \d+ entr(y|ies)\n/);
    expect(m.text).toMatch(/\nIn 31 to 90 days: \d+ entr(y|ies)\n/);
    expect(m.text).toContain("14 Jan 2027");
    expect(m.text).toContain(`Stop the weekly Switch List (${UNSUB})`);
    expect(m.text).toContain("free for up to 3 public repos");
    // Every listed date line carries a confidence label.
    const lines = m.text.split("\n").filter((l) => /^- \d{1,2} [A-Z][a-z]{2} \d{4}/.test(l));
    expect(lines.length).toBeGreaterThan(5);
    for (const l of lines) expect(l).toMatch(/(Official\.|Reported, check vendor\.)/);
    expectClean(m.text);
    expectClean(m.html);
  });
});
