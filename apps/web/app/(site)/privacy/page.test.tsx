// /privacy in both states, and every fact it states checked against the code that does it.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { getTableColumns } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/pg-core";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { installations, purchases, repoPreviews, subscriptions, userTokens } from "@/lib/db/schema";
import { EMAIL_LOG_RETENTION_DAYS, UNCONFIRMED_RETENTION_DAYS } from "@/lib/alerts/cron";
import { OAUTH_COOKIE_MAX_AGE_SECONDS } from "@/lib/auth/oauth";
import { SESSION_MAX_AGE_SECONDS } from "@/lib/auth/session";
import { resetEnvCache } from "@/lib/env";
import { PROCESSORS } from "@/lib/public/privacy-facts";
import PrivacyPage, { metadata } from "./page";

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

const render = () => renderToStaticMarkup(PrivacyPage());
const text = (m: string) =>
  m.replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");

function clean(m: string) {
  expect(m).not.toMatch(/\bNaN\b|\bundefined\b|\[object Object\]/);
  expect(m).not.toMatch(/[\u2013\u2014]/);
}

describe("privacy without legal details", () => {
  it("keeps the draft banner and says who we are is not set yet", () => {
    const m = render();
    clean(m);
    const t = text(m);
    expect(t).toContain("Draft. The company name and country are not filled in yet.");
    expect(t).toContain("Legal details not set yet.");
  });
});

describe("privacy with legal details", () => {
  it("names the company and drops the draft banner", () => {
    setEnv({ LEGAL_ENTITY_NAME: "Acme Test Co", LEGAL_COUNTRY: "Testland" });
    const m = render();
    clean(m);
    const t = text(m);
    expect(t).not.toContain("Draft. The company name and country are not filled in yet.");
    expect(t).not.toContain("Legal details not set yet.");
    expect(t).toContain('"We" on this page means Acme Test Co');
    expect(t).toContain("Adapted from the Basecamp open-source policies / CC BY 4.0");
  });
});

describe("privacy facts match the code", () => {
  it("cookies: only the session and the sign-in state cookie, with their real lifetimes", () => {
    expect(SESSION_MAX_AGE_SECONDS).toBe(30 * 86_400);
    expect(OAUTH_COOKIE_MAX_AGE_SECONDS).toBe(10 * 60);
    const t = text(render());
    expect(t).toContain("Two, both needed to sign in, and none for tracking");
    expect(t).toContain("keeps you signed in for up to 30 days");
    expect(t).toContain("It lasts 10 minutes.");
    expect(t).toContain("If you never start signing in, the site sets no cookies.");
  });

  it("alerts: retention numbers from the alerts cron", () => {
    const t = text(render());
    expect(t).toContain(`Addresses that never confirm are deleted after ${UNCONFIRMED_RETENTION_DAYS} days.`);
    expect(t).toContain(`${EMAIL_LOG_RETENTION_DAYS} days (about 13 months)`);
    expect(t).toContain("do-not-email list");
    expect(t).toContain("no tracking pixels and no tracked links");
  });

  it("checker: keeps a fix preview, not the repo", () => {
    const t = text(render());
    expect(t).toContain("a short fix preview (the lines it would change, with a few lines around each)");
    expect(t).toContain("It does not keep a copy of the repo.");
  });

  it("dashboard: no copy of private code, hashed report links, email via the read-only permission", () => {
    const t = text(render());
    expect(t).toContain("We do not keep a copy of your code.");
    expect(t).toContain("we store only a hash of the secret part of the link");
    expect(t).toContain("read-only Email addresses permission");
    expect(t).toContain("They are encrypted before they are stored.");
  });

  it("limits, counting, payments and no AI training", () => {
    const t = text(render());
    expect(t).toContain("We never store your IP address");
    expect(t).toContain("no third-party analytics");
    expect(t).toContain("Your card details go to Stripe and never reach us.");
    expect(t).toContain("We do not use your code or your data to train AI models");
    expect(t).toContain("records of one-off payments");
  });

  it("lists every processor with its policy link", () => {
    const m = render();
    for (const p of PROCESSORS) {
      expect(text(m)).toContain(p.name);
      expect(m).toContain(`href="${p.policy}"`);
    }
  });

  it("credits the Basecamp policies under CC BY 4.0 at the end of the page", () => {
    const m = render();
    const t = text(m);
    expect(m).toContain('href="https://github.com/basecamp/policies"');
    expect(m).toContain('href="https://creativecommons.org/licenses/by/4.0/"');
    expect(t).toContain("Adapted from the Basecamp open-source policies / CC BY 4.0");
    expect(t.lastIndexOf("Adapted from")).toBeGreaterThan(t.indexOf("Changes and questions"));
  });

  it("does not call itself a draft in the search description", () => {
    expect(String(metadata.description)).not.toMatch(/draft/i);
  });
});

// Second review (verify-offers-legal): claims that did not match the code. Each test checks the code
// fact first, then the page text, so a later code change that makes the page wrong fails here.
describe("privacy facts checked against the code, second review", () => {
  const root = fileURLToPath(new URL("../../..", import.meta.url));
  const source = (p: string) => readFileSync(join(root, p), "utf8");
  const fk = (table: Parameters<typeof getTableConfig>[0], column: string) =>
    getTableConfig(table).foreignKeys.find((f) => f.reference().columns.some((c) => c.name === column));

  it("email: also fills in Stripe's checkout form, so the page does not say dashboard emails only", () => {
    expect(source("lib/billing/checkout.ts")).toContain("customer_email: user.email");
    const t = text(render());
    expect(t).not.toContain("We use it only for the dashboard emails");
    expect(t).toContain("and to fill in the email on Stripe's checkout page when you buy");
  });

  it("payments: says what checkout sends Stripe (account ID, the GitHub email, the Fix-now repo)", () => {
    const checkout = source("lib/billing/checkout.ts");
    expect(checkout).toContain("client_reference_id: user.id");
    expect(checkout).toMatch(/metadata: \{ user_id: user\.id, kind: "fixnow", \.\.\.\(repo \? \{ repo \} : \{\}\) \}/);
    const t = text(render());
    expect(t).toContain("we send Stripe your Breakdate account ID");
    expect(t).toContain("for Fix-now the repo name, if you typed one");
    expect(t).toContain("If Stripe does not know you yet, we also send the email from your GitHub account");
  });

  it("deleted accounts: one-off payment rows keep Stripe's customer ID and the repo name; subscriptions go", () => {
    const cols = getTableColumns(purchases);
    expect(cols.stripeCustomerId).toBeDefined();
    expect(cols.repoFullName).toBeDefined();
    expect(fk(purchases, "user_id")?.onDelete).toBe("set null");
    expect(fk(subscriptions, "user_id")?.onDelete).toBe("cascade");
    const t = text(render());
    expect(t).not.toContain("without the link to you");
    expect(t).toContain("for Fix-now, the repo name) after an account is deleted");
    expect(t).toContain("but Stripe's customer ID in them still matches Stripe's own records");
    expect(t).toContain("Subscription records are deleted with the account.");
  });

  it("unsubscribing keeps the watches, marked as stopped, so the page does not say only the address stays", () => {
    const unsub = source("lib/alerts/unsubscribe.ts");
    expect(unsub).toContain('status: "stopped" as const');
    expect(unsub).not.toMatch(/\.delete\(alertWatches\)/);
    expect(source("lib/alerts/cron.ts")).toMatch(/\.delete\(alertWatches\)\.where\(and\(eq\(alertWatches\.status, "pending"\)/);
    const t = text(render());
    expect(t).not.toContain("then only the do-not-email list");
    expect(t).toContain("with the repos you watched marked as stopped");
    expect(t).toContain("After that we keep the address and its watches, marked as stopped");
  });

  it("one-click unsubscribe is on alert and Switch List emails, not on the confirm email", () => {
    expect(source("lib/email/templates/confirm.ts")).not.toMatch(/unsubscribe/i);
    expect(source("lib/email/templates/repo-alert.ts")).toMatch(/unsubscribe:/);
    expect(source("lib/email/templates/digest.ts")).toMatch(/unsubscribe:/);
    const t = text(render());
    expect(t).not.toContain("Every email has a one-click unsubscribe.");
    expect(t).toContain("Every alert email and every Switch List email has a one-click unsubscribe.");
  });

  it("private repo previews keep the repo name as well as the counts", () => {
    expect(getTableColumns(repoPreviews).repoFullName).toBeDefined();
    const t = text(render());
    expect(t).not.toContain("does not cover yet keeps only counts");
    expect(t).toContain("keeps only the repo name and counts: no code, no diff and no file names");
  });

  it("cookies: the sign-in cookie is set as soon as sign-in starts, before it finishes", () => {
    expect(source("app/api/auth/login/route.ts")).toContain("res.cookies.set(OAUTH_COOKIE");
    const t = text(render());
    expect(t).not.toContain("If you never sign in, the site sets no cookies.");
    expect(t).toContain("If you never start signing in, the site sets no cookies.");
  });

  it("rate limits: counted on more than the checker", () => {
    expect(source("lib/billing/checkout.ts")).toContain('bucket: "billing-checkout"');
    expect(source("app/api/alerts/subscribe/route.ts") + source("lib/alerts/subscribe.ts")).toContain('bucket: "alerts-subscribe"');
    const t = text(render());
    expect(t).not.toContain("overloading the checker, we count");
    expect(t).toContain("we count requests per IP address on the checker, alert sign-ups, checkout and client report links");
  });

  it("GitHub tokens: the access token and the refresh token are both kept, both encrypted", () => {
    const cols = getTableColumns(userTokens);
    expect(cols.accessTokenEnc).toBeDefined();
    expect(cols.refreshTokenEnc).toBeDefined();
    const t = text(render());
    expect(t).toContain("The GitHub tokens that let Breakdate see which repos you gave the Breakdate GitHub App. They are encrypted before they are stored.");
  });

  it("installations: says the installation record is kept while the app is installed", () => {
    expect(getTableColumns(installations).accountLogin).toBeDefined();
    expect(source("lib/dashboard/webhook.ts")).toContain("await db.delete(installations).where(eq(installations.id, id));");
    const t = text(render());
    expect(t).toContain("While the app is installed, we keep the installation's ID and the name of the GitHub account it is on.");
  });

  it("the skills installer: names its own install counts and how to turn them off", () => {
    expect(source("../../skill/README.md")).toContain("DISABLE_TELEMETRY=1");
    const t = text(render());
    expect(t).toContain("sends anonymous install counts to its own site");
    expect(t).toContain("DISABLE_TELEMETRY=1");
  });
});
