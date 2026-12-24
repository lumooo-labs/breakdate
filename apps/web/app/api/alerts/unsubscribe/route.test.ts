import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { deliverAlert } from "@/lib/alerts/deliver";
import { clearTestEnv, mockResend, setTestEnv, unsubscribeTokenFrom } from "@/lib/alerts/test-utils";
import { findUnsubscribe } from "@/lib/alerts/unsubscribe";
import { hashToken } from "@/lib/alerts/tokens";
import { alertSubscribers, alertWatches, emailLog } from "@/lib/db/schema";
import { useTestDb } from "@/test/helpers/db";
import { GET, POST } from "./route";

const t = useTestDb();

beforeEach(() => setTestEnv());
afterEach(() => clearTestEnv());

/** An active subscriber with a repo watch and a general watch, and one alert email for the repo watch. */
async function setup() {
  const [sub] = await t.db.insert(alertSubscribers).values({ email: "dev@example.com", confirmed: true }).returning();
  const [repoWatch] = await t.db
    .insert(alertWatches)
    .values({ subscriberId: sub!.id, kind: "repo", repoFullName: "acme/app", target: "repo:acme/app", status: "active" })
    .returning();
  const [general] = await t.db
    .insert(alertWatches)
    .values({ subscriberId: sub!.id, kind: "general", target: "general", status: "active" })
    .returning();
  const resend = mockResend();
  const result = await deliverAlert({
    subscriberId: sub!.id,
    watchId: repoWatch!.id,
    to: sub!.email,
    kind: "countdown",
    dedupeKey: "t:2027-01-14:30",
    build: ({ unsubscribeUrl }) => ({ subject: "acme/app breaks in 23 days", text: `Stop alerts: ${unsubscribeUrl}`, html: "<p>x</p>" }),
  });
  expect(result).toBe("sent");
  const email = resend.sent[0]!;
  return { sub: sub!, repoWatch: repoWatch!, general: general!, email, token: unsubscribeTokenFrom(email) };
}

const statuses = async () => Object.fromEntries((await t.db.select().from(alertWatches)).map((w) => [w.target, w.status]));

describe("alert emails", () => {
  it("carry one-click List-Unsubscribe headers and store only a hash of the token", async () => {
    const { email, token } = await setup();
    expect(email.body.headers).toEqual({
      "List-Unsubscribe": `<http://localhost:3000/api/alerts/unsubscribe?token=${token}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
    const [log] = await t.db.select().from(emailLog);
    expect(log!.unsubscribeTokenHash).toBe(hashToken(token));
    expect(JSON.stringify(log)).not.toContain(token);
    expect(JSON.stringify(log)).not.toContain("dev@example.com");
  });
});

describe("/api/alerts/unsubscribe", () => {
  it("one-click POST from a mail app stops every email to the address", async () => {
    const { token } = await setup();
    const res = await POST(
      new Request(`http://localhost:3000/api/alerts/unsubscribe?token=${token}`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "List-Unsubscribe=One-Click",
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Unsubscribed");
    expect(await statuses()).toEqual({ "repo:acme/app": "stopped", general: "stopped" });
    const [sub] = await t.db.select().from(alertSubscribers);
    expect(sub!.unsubscribedAt).not.toBeNull();
  });

  it("the page's button can stop just this repo, then everything", async () => {
    const { token } = await setup();
    const form = (scope: string) =>
      new Request("http://localhost:3000/api/alerts/unsubscribe", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", "sec-fetch-site": "same-origin" },
        body: new URLSearchParams({ token, scope }).toString(),
      });
    const res = await POST(form("watch"));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/alerts/unsubscribe?token=${token}&done=watch`);
    expect(await statuses()).toEqual({ "repo:acme/app": "stopped", general: "active" });
    expect(await findUnsubscribe(token)).toEqual({ kind: "repo", repo: "acme/app", watchActive: false, allStopped: false });

    await POST(form("all"));
    expect(await statuses()).toEqual({ "repo:acme/app": "stopped", general: "stopped" });
    expect((await findUnsubscribe(token))?.allStopped).toBe(true);
  });

  it("GET changes nothing and sends the browser to the page", async () => {
    const { token } = await setup();
    const res = await GET(new Request(`http://localhost:3000/api/alerts/unsubscribe?token=${token}`));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/alerts/unsubscribe?token=${token}`);
    expect(await statuses()).toEqual({ "repo:acme/app": "active", general: "active" });
  });

  it("answers 404 for an unknown token and changes nothing", async () => {
    await setup();
    const res = await POST(
      new Request(`http://localhost:3000/api/alerts/unsubscribe?token=${"B".repeat(43)}`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "List-Unsubscribe=One-Click",
      }),
    );
    expect(res.status).toBe(404);
    expect(await statuses()).toEqual({ "repo:acme/app": "active", general: "active" });
  });
});
