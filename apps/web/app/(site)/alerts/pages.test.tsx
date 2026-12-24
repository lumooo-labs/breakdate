// Renders the /alerts pages to HTML (server components called directly, then static markup).
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { confirmByToken } from "@/lib/alerts/confirm";
import { deliverAlert } from "@/lib/alerts/deliver";
import { subscribe } from "@/lib/alerts/subscribe";
import { clearTestEnv, confirmTokenFrom, mockResend, setTestEnv, unsubscribeTokenFrom } from "@/lib/alerts/test-utils";
import { alertSubscribers, alertWatches } from "@/lib/db/schema";
import { useTestDb } from "@/test/helpers/db";
import ConfirmPage from "./confirm/page";
import AlertsPage from "./page";
import UnsubscribePage from "./unsubscribe/page";

const t = useTestDb();
const DASHES = /[\u2012\u2013\u2014\u2015]/;

beforeEach(() => setTestEnv());
afterEach(() => clearTestEnv());

const sp = (v: Record<string, string>) => Promise.resolve(v);
const html = async (el: Promise<React.ReactElement> | React.ReactElement) => renderToStaticMarkup(await el);

describe("/alerts", () => {
  it("shows both options, the form, OpenAI dates with sources, and what we keep", async () => {
    const out = await html(AlertsPage({ searchParams: sp({}) }));
    expect(out).toContain("Email alerts");
    expect(out).toContain("Watch a repo");
    expect(out).toContain("The weekly Switch List");
    expect(out).toContain('action="/api/alerts/subscribe"');
    expect(out).toContain('name="website"');
    expect(out).toContain("Next OpenAI dates");
    expect(out).toContain("Official source");
    expect(out).toContain("never confirm are deleted after 30 days");
    expect(out).not.toMatch(DASHES);
  });

  it("shows results of form posts made without JavaScript", async () => {
    expect(await html(AlertsPage({ searchParams: sp({ sent: "1" }) }))).toContain("Check your inbox");
    const bad = await html(AlertsPage({ searchParams: sp({ error: "invalid-email", repo: "acme/app" }) }));
    expect(bad).toContain("Enter an email address like name@example.com.");
    expect(bad).toContain('value="acme/app"');
    expect(await html(AlertsPage({ searchParams: sp({ error: "rate-limited" }) }))).toContain("Too many sign-ups");
  });

  it("says so instead of showing the form when email is not configured", async () => {
    setTestEnv({ RESEND_API_KEY: undefined });
    const out = await html(AlertsPage({ searchParams: sp({}) }));
    expect(out).toContain("not switched on");
    expect(out).not.toContain('action="/api/alerts/subscribe"');
  });
});

describe("/alerts/confirm", () => {
  it("changes nothing when opened: it shows the address, what it turns on and a Confirm button", async () => {
    const resend = mockResend();
    await subscribe({ email: "dev@example.com", repo: "acme/app", weekly: true });
    const token = confirmTokenFrom(resend.sent[0]!);
    const out = await html(ConfirmPage({ searchParams: sp({ token }) }));
    expect(out).toContain("Confirm email alerts");
    expect(out).toContain("dev@example.com");
    expect(out).toContain("acme/app");
    expect(out).toContain("goes out on Mondays");
    expect(out).toContain('action="/api/alerts/confirm"');
    expect(out).toContain(`name="token" value="${token}"`);
    expect(out).not.toMatch(DASHES);
    // Opening it twice, as a mail scanner and then the person would, still changes nothing.
    await html(ConfirmPage({ searchParams: sp({ token }) }));
    const [watch] = await t.db.select().from(alertWatches);
    expect(watch!.status).toBe("pending");
  });

  it("explains what comes next after the button, and says already signed up later", async () => {
    const resend = mockResend();
    await subscribe({ email: "dev@example.com", repo: "acme/app", weekly: true });
    const token = confirmTokenFrom(resend.sent[0]!);
    await confirmByToken(token);
    const out = await html(ConfirmPage({ searchParams: sp({ token, done: "1" }) }));
    expect(out).toContain("You are signed up");
    expect(out).toContain('href="/check?repo=acme/app"');
    expect(out).toContain("goes out on Mondays");
    expect(out).not.toContain('action="/api/alerts/confirm"');
    expect(await html(ConfirmPage({ searchParams: sp({ token }) }))).toContain("already signed up");
  });

  it("asks to press again when the button did not go through", async () => {
    const resend = mockResend();
    await subscribe({ email: "dev@example.com", repo: "acme/app", weekly: false });
    const token = confirmTokenFrom(resend.sent[0]!);
    const out = await html(ConfirmPage({ searchParams: sp({ token, error: "1" }) }));
    expect(out).toContain("That did not go through. Press the button again.");
    expect(out).toContain('action="/api/alerts/confirm"');
  });

  it("explains a bad link and offers the form again", async () => {
    const out = await html(ConfirmPage({ searchParams: sp({ token: "nope" }) }));
    expect(out).toContain("This link does not work");
    expect(out).toContain('role="alert"');
    expect(out).toContain('action="/api/alerts/subscribe"');
  });
});

describe("/alerts/unsubscribe", () => {
  async function alertToken() {
    const [sub] = await t.db.insert(alertSubscribers).values({ email: "dev@example.com", confirmed: true }).returning();
    const [watch] = await t.db
      .insert(alertWatches)
      .values({ subscriberId: sub!.id, kind: "repo", repoFullName: "acme/app", target: "repo:acme/app", status: "active" })
      .returning();
    const resend = mockResend();
    await deliverAlert({
      subscriberId: sub!.id,
      watchId: watch!.id,
      to: sub!.email,
      kind: "countdown",
      dedupeKey: "t:2027-01-14:30",
      build: ({ unsubscribeUrl }) => ({ subject: "s", text: unsubscribeUrl, html: "<p>s</p>" }),
    });
    return unsubscribeTokenFrom(resend.sent[0]!);
  }

  it("shows one button and changes nothing just by opening", async () => {
    const token = await alertToken();
    const out = await html(UnsubscribePage({ searchParams: sp({ token }) }));
    expect(out).toContain("Stop alerts for acme/app?");
    expect(out).toContain('action="/api/alerts/unsubscribe"');
    expect(out).toContain('name="scope"');
    const [watch] = await t.db.select().from(alertWatches);
    expect(watch!.status).toBe("active");
  });

  it("shows the result after unsubscribing, and explains a bad link", async () => {
    const token = await alertToken();
    await t.db.update(alertWatches).set({ status: "stopped" });
    expect(await html(UnsubscribePage({ searchParams: sp({ token, done: "watch" }) }))).toContain("You will not get alerts for acme/app any more.");
    await t.db.update(alertSubscribers).set({ unsubscribedAt: new Date() });
    expect(await html(UnsubscribePage({ searchParams: sp({ token }) }))).toContain("will not send any more emails");
    expect(await html(UnsubscribePage({ searchParams: sp({ token: "x" }) }))).toContain("This link does not work");
  });
});
