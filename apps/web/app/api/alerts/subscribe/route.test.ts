// Sign-up through the route handler, against a real (in-memory) Postgres.
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as legacyRoutePost } from "@/app/api/alerts/route";
import { confirmByToken } from "@/lib/alerts/confirm";
import { SUBSCRIBE_ERRORS, SUBSCRIBE_OK } from "@/lib/alerts/messages";
import { CONFIRM_CAP_PER_DAY, CONFIRM_CAP_PER_HOUR, SUBSCRIBE_LIMIT_PER_HOUR, subscribe } from "@/lib/alerts/subscribe";
import { clearTestEnv, confirmTokenFrom, mockResend, setTestEnv, subscribeRequest } from "@/lib/alerts/test-utils";
import { hashToken } from "@/lib/alerts/tokens";
import { alertSubscribers, alertWatches, emailLog } from "@/lib/db/schema";
import { useTestDb } from "@/test/helpers/db";
import { POST as routePost } from "./route";

// Next.js runs after() callbacks once the response is sent. Here they wait in a list until flush().
const deferred = vi.hoisted(() => ({ tasks: [] as (() => unknown)[] }));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (task: () => unknown) => {
    deferred.tasks.push(task);
  },
}));

async function flush() {
  while (deferred.tasks.length > 0) await deferred.tasks.shift()!();
}

/** The route as a browser sees it: the response, then the work after it. */
async function POST(req: Request): Promise<Response> {
  const res = await routePost(req);
  await flush();
  return res;
}

async function legacyPost(req: Request): Promise<Response> {
  const res = await legacyRoutePost(req);
  await flush();
  return res;
}

const t = useTestDb();

beforeEach(() => {
  deferred.tasks.length = 0;
  setTestEnv();
});
afterEach(() => clearTestEnv());

/** Confirm emails already sent to other people, `minutesAgo` minutes ago. */
async function seedConfirms(n: number, minutesAgo: number) {
  const [other] = await t.db.insert(alertSubscribers).values({ email: "other@example.com" }).returning();
  const createdAt = new Date(Date.now() - minutesAgo * 60_000);
  await t.db
    .insert(emailLog)
    .values(Array.from({ length: n }, (_, i) => ({ subscriberId: other!.id, kind: "confirm" as const, dedupeKey: `c:seed${i}`, status: "sent" as const, createdAt })));
}

async function rows() {
  return {
    subscribers: await t.db.select().from(alertSubscribers),
    watches: await t.db.select().from(alertWatches),
    log: await t.db.select().from(emailLog),
  };
}

describe("POST /api/alerts/subscribe", () => {
  it("creates an unconfirmed subscriber and a pending watch, and sends one confirm email", async () => {
    const resend = mockResend();
    const res = await POST(subscribeRequest({ email: " Dev@Example.com ", repo: "https://github.com/acme/app" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, message: SUBSCRIBE_OK });

    const { subscribers, watches, log } = await rows();
    expect(subscribers).toHaveLength(1);
    expect(subscribers[0]).toMatchObject({ email: "dev@example.com", confirmed: false });
    expect(watches).toHaveLength(1);
    expect(watches[0]).toMatchObject({ kind: "repo", repoFullName: "acme/app", target: "repo:acme/app", status: "pending" });
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ kind: "confirm", status: "sent", providerId: "msg_1", watchId: null });

    expect(resend.sent).toHaveLength(1);
    const email = resend.sent[0]!;
    expect(email.body.to).toEqual(["dev@example.com"]);
    expect(email.body.subject).toBe("Confirm your Breakdate alerts");
    expect(email.body.text).toContain("acme/app");
    expect(email.body.text).not.toContain("The Switch List");
  });

  it("stores only a hash of the confirm token", async () => {
    const resend = mockResend();
    await POST(subscribeRequest({ email: "dev@example.com", repo: "acme/app" }));
    const token = confirmTokenFrom(resend.sent[0]!);
    const [watch] = await t.db.select().from(alertWatches);
    expect(watch!.confirmTokenHash).toBe(hashToken(token));
    expect(watch!.confirmTokenHash).not.toBe(token);
    // The raw token appears in no column of any alerts table.
    const dump = await t.client.query<{ j: string }>(
      `select (select coalesce(json_agg(s), '[]')::text from alert_subscribers s) || (select coalesce(json_agg(w), '[]')::text from alert_watches w) || (select coalesce(json_agg(l), '[]')::text from email_log l) as j`,
    );
    expect(dump.rows[0]!.j).not.toContain(token);
  });

  it("answers the same for a new address, a repeat and an address already signed up, without extra emails", async () => {
    const resend = mockResend();
    const first = await POST(subscribeRequest({ email: "dev@example.com", repo: "acme/app" }));
    const again = await POST(subscribeRequest({ email: "dev@example.com", repo: "acme/app" }));
    expect(resend.sent).toHaveLength(1); // the repeat within 10 minutes keeps the first link

    const confirmed = await confirmByToken(confirmTokenFrom(resend.sent[0]!));
    expect(confirmed.status).toBe("confirmed");
    const already = await POST(subscribeRequest({ email: "dev@example.com", repo: "acme/app" }));
    expect(resend.sent).toHaveLength(1); // already active: nothing to send

    const bodies = await Promise.all([first, again, already].map((r) => r.json()));
    expect(new Set(bodies.map((b) => JSON.stringify(b))).size).toBe(1);
    expect([first, again, already].map((r) => r.status)).toEqual([200, 200, 200]);
  });

  it("asks a confirmed address to confirm each new watch", async () => {
    const resend = mockResend();
    await POST(subscribeRequest({ email: "dev@example.com", repo: "acme/app" }));
    await confirmByToken(confirmTokenFrom(resend.sent[0]!));
    await POST(subscribeRequest({ email: "dev@example.com", repo: "acme/other" }));
    expect(resend.sent).toHaveLength(2);
    expect(resend.sent[1]!.body.text).toContain("acme/other");
    expect(resend.sent[1]!.body.text).not.toContain("acme/app");
    const watches = await t.db.select().from(alertWatches);
    expect(watches.find((w) => w.repoFullName === "acme/other")?.status).toBe("pending");
    expect(watches.find((w) => w.repoFullName === "acme/app")?.status).toBe("active");
  });

  it("caps confirm emails per address per day", async () => {
    const resend = mockResend();
    for (let i = 0; i < 7; i++) await POST(subscribeRequest({ email: "dev@example.com", repo: `acme/app${i}` }, { headers: { "x-forwarded-for": `198.51.100.${i}` } }));
    expect(resend.sent).toHaveLength(5);
  });

  it("covers the weekly Switch List with the same link when asked, and alone when there is no repo", async () => {
    const resend = mockResend();
    await POST(subscribeRequest({ email: "dev@example.com", repo: "acme/app", weekly: "1" }));
    await POST(subscribeRequest({ email: "other@example.com" }));
    const watches = await t.db.select().from(alertWatches);
    expect(watches.map((w) => w.target).sort()).toEqual(["general", "general", "repo:acme/app"]);
    expect(resend.sent[0]!.body.text).toContain("The Switch List");
    expect(resend.sent[0]!.body.text).toContain("acme/app");
    expect(resend.sent[1]!.body.text).toContain("The Switch List");

    const result = await confirmByToken(confirmTokenFrom(resend.sent[0]!));
    expect(result).toEqual({ status: "confirmed", repos: ["acme/app"], general: true });
  });

  it("pretends to succeed for bots and stores nothing", async () => {
    const resend = mockResend();
    const res = await POST(subscribeRequest({ email: "dev@example.com", website: "http://spam.example" }));
    expect(res.status).toBe(200);
    expect((await res.json()).ok).toBe(true);
    expect(resend.fn).not.toHaveBeenCalled();
    expect((await rows()).subscribers).toHaveLength(0);
  });

  it("explains bad fields inline", async () => {
    mockResend();
    const bad = await POST(subscribeRequest({ email: "nope", repo: "acme/app" }));
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ error: "invalid-email", fields: { email: expect.any(String) } });
    const badRepo = await POST(subscribeRequest({ email: "dev@example.com", repo: "not a repo" }));
    expect(await badRepo.json()).toMatchObject({ error: "invalid-repo", fields: { repo: expect.any(String) } });
  });

  it("refuses posts from other sites", async () => {
    const resend = mockResend();
    const res = await POST(subscribeRequest({ email: "dev@example.com" }, { headers: { "sec-fetch-site": "cross-site" } }));
    expect(res.status).toBe(403);
    expect(resend.fn).not.toHaveBeenCalled();
  });

  it("stores no address and sends nothing when email is not configured", async () => {
    setTestEnv({ RESEND_API_KEY: undefined });
    const resend = mockResend();
    const res = await POST(subscribeRequest({ email: "dev@example.com", repo: "acme/app" }));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe("not-configured");
    expect(resend.fn).not.toHaveBeenCalled();
    expect((await rows()).subscribers).toHaveLength(0);
  });

  it("rate limits by IP", async () => {
    mockResend();
    let last: Response | undefined;
    for (let i = 0; i <= SUBSCRIBE_LIMIT_PER_HOUR; i++) last = await POST(subscribeRequest({ email: `dev${i}@example.com` }));
    expect(last!.status).toBe(429);
    expect(last!.headers.get("retry-after")).toBeTruthy();
  });

  it("answers before it looks up the address or sends anything", async () => {
    const resend = mockResend();
    const res = await routePost(subscribeRequest({ email: "dev@example.com", repo: "acme/app" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, message: SUBSCRIBE_OK });
    // Nothing about the address has been read or written yet, and no email has gone out.
    expect(resend.fn).not.toHaveBeenCalled();
    expect((await rows()).subscribers).toHaveLength(0);
    expect(deferred.tasks).toHaveLength(1);
    await flush();
    expect(resend.sent).toHaveLength(1);
    expect((await rows()).watches).toHaveLength(1);
  });

  it("runs the same queries before answering, whether or not the address is signed up", async () => {
    const resend = mockResend();
    await POST(subscribeRequest({ email: "dev@example.com", repo: "acme/app" }));
    await confirmByToken(confirmTokenFrom(resend.sent[0]!));
    const spy = vi.spyOn(t.client, "query");
    const answer = async (email: string, ip: string) => {
      spy.mockClear();
      const res = await routePost(subscribeRequest({ email, repo: "acme/app" }, { headers: { "x-forwarded-for": ip } }));
      // The rate limiter prunes old rows in the background now and then; that is not part of the answer.
      const sqls = spy.mock.calls.map((c) => String(c[0])).filter((q) => !q.startsWith('delete from "rate_limits"'));
      deferred.tasks.length = 0;
      return { status: res.status, body: await res.json(), sqls };
    };
    const known = await answer("dev@example.com", "198.51.100.1");
    const fresh = await answer("new@example.org", "198.51.100.2");
    spy.mockRestore();
    expect(fresh).toEqual(known);
    expect(known.sqls.length).toBeGreaterThan(0);
    expect(known.sqls.join("\n")).not.toMatch(/alert_subscribers|alert_watches/);
  });

  it("does not report a failed send (the answer comes first), and lets the person try again at once", async () => {
    const resend = mockResend((n) => (n === 1 ? 500 : 200));
    const failed = await POST(subscribeRequest({ email: "dev@example.com", repo: "acme/app" }));
    expect(failed.status).toBe(200);
    expect(await failed.json()).toEqual({ ok: true, message: SUBSCRIBE_OK });
    const [log] = await t.db.select().from(emailLog);
    expect(log).toMatchObject({ status: "failed", error: "error" });
    const retry = await POST(subscribeRequest({ email: "dev@example.com", repo: "acme/app" }));
    expect(retry.status).toBe(200);
    expect(resend.sent).toHaveLength(1);
  });

  it("logs an address the provider refuses, with the same answer", async () => {
    mockResend(() => 422);
    const res = await POST(subscribeRequest({ email: "dev@example.com" }));
    expect(res.status).toBe(200);
    const [log] = await t.db.select().from(emailLog);
    expect(log).toMatchObject({ status: "failed", error: "rejected" });
  });

  it("pauses sign-ups when the site-wide hourly cap on confirm emails is reached, and tells the owner once", async () => {
    await seedConfirms(CONFIRM_CAP_PER_HOUR, 30);
    const resend = mockResend();
    const res = await POST(subscribeRequest({ email: "dev@example.com", repo: "acme/app" }));
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("3600");
    expect(await res.json()).toMatchObject({ error: "busy", message: SUBSCRIBE_ERRORS.busy });
    expect((await t.db.select().from(alertSubscribers)).map((s) => s.email)).toEqual(["other@example.com"]);

    // One note to the owner, with no addresses in it.
    expect(resend.sent).toHaveLength(1);
    expect(resend.sent[0]!.body.to).toEqual(["support@example.test"]);
    expect(resend.sent[0]!.body.subject).toContain(`${CONFIRM_CAP_PER_HOUR} confirm emails in the last hour`);
    expect(resend.sent[0]!.body.text).not.toContain("example.com");

    const again = await POST(subscribeRequest({ email: "dev2@example.com" }));
    expect(again.status).toBe(503);
    expect(resend.sent).toHaveLength(1);
    const metrics = await t.db.execute(sql`select event, count from metrics_daily where event = 'alert_confirm_capped'`);
    expect(JSON.stringify(metrics)).toContain('"count":2');
  });

  it("pauses sign-ups when the site-wide daily cap is reached, and counts only confirm emails that did not fail", async () => {
    await seedConfirms(CONFIRM_CAP_PER_DAY - 1, 120);
    mockResend();
    expect((await POST(subscribeRequest({ email: "a@example.com" }))).status).toBe(200);
    const busy = await POST(subscribeRequest({ email: "b@example.com" }));
    expect(busy.status).toBe(503);
    expect((await busy.json()).error).toBe("busy");
    await t.db.update(emailLog).set({ status: "failed" }).where(eq(emailLog.dedupeKey, "c:seed0"));
    expect((await POST(subscribeRequest({ email: "b@example.com" }))).status).toBe(200);
  });

  it("checks the cap again just before sending, for requests already answered", async () => {
    const resend = mockResend();
    const res = await routePost(subscribeRequest({ email: "dev@example.com" }));
    expect(res.status).toBe(200);
    await seedConfirms(CONFIRM_CAP_PER_HOUR, 1);
    await flush();
    expect(resend.sent.map((m) => m.body.to[0])).toEqual(["support@example.test"]);
    expect(await subscribe({ email: "x@example.com", repo: null, weekly: true })).toEqual({ status: "capped", cap: "hour" });
  });

  it("sends form posts without JavaScript back to /alerts", async () => {
    mockResend();
    const ok = await POST(subscribeRequest({ email: "dev@example.com", repo: "acme/app" }, { json: false }));
    expect(ok.status).toBe(303);
    expect(ok.headers.get("location")).toBe("/alerts?sent=1#watch");
    const bad = await POST(subscribeRequest({ email: "nope", repo: "acme/app" }, { json: false }));
    expect(bad.headers.get("location")).toBe("/alerts?error=invalid-email&repo=acme%2Fapp#watch");
  });

  it("refuses oversized bodies", async () => {
    mockResend();
    const res = await POST(subscribeRequest({ email: "dev@example.com", junk: "x".repeat(9000) }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("bad-request");
  });

  it("also answers on the scaffold's /api/alerts address", async () => {
    const resend = mockResend();
    const res = await legacyPost(subscribeRequest({ email: "dev@example.com" }, { path: "/api/alerts" }));
    expect(res.status).toBe(200);
    expect(resend.sent).toHaveLength(1);
  });

  it("counts sign-ups without personal data", async () => {
    mockResend();
    await POST(subscribeRequest({ email: "dev@example.com" }));
    const metrics = await t.db.execute(sql`select event, count from metrics_daily`);
    expect(JSON.stringify(metrics)).toContain("alert_subscribed");
    expect(JSON.stringify(metrics)).not.toContain("example.com");
    const [sub] = await t.db.select().from(alertSubscribers).where(eq(alertSubscribers.email, "dev@example.com"));
    expect(sub).toBeTruthy();
  });
});
