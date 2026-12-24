// The Confirm button on /alerts/confirm, against a real (in-memory) Postgres.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { subscribe } from "@/lib/alerts/subscribe";
import { clearTestEnv, confirmTokenFrom, mockResend, setTestEnv } from "@/lib/alerts/test-utils";
import { alertSubscribers, alertWatches } from "@/lib/db/schema";
import { useTestDb } from "@/test/helpers/db";
import { GET, POST } from "./route";

const t = useTestDb();

beforeEach(() => setTestEnv());
afterEach(() => clearTestEnv());

async function signUp(now?: Date) {
  const resend = mockResend();
  expect((await subscribe({ email: "dev@example.com", repo: "acme/app", weekly: false }, { now })).status).toBe("sent");
  return confirmTokenFrom(resend.sent[0]!);
}

function press(token: string, opts: { json?: boolean; site?: string } = {}): Request {
  return new Request("http://localhost:3000/api/alerts/confirm", {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "sec-fetch-site": opts.site ?? "same-origin",
      accept: opts.json ? "application/json" : "text/html",
    },
    body: new URLSearchParams({ token }).toString(),
  });
}

const status = async () => (await t.db.select().from(alertWatches))[0]!.status;

describe("/api/alerts/confirm", () => {
  it("GET changes nothing and sends the browser to the page", async () => {
    const token = await signUp();
    const res = await GET(new Request(`http://localhost:3000/api/alerts/confirm?token=${token}`));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/alerts/confirm?token=${token}`);
    expect(await status()).toBe("pending");
  });

  it("the button turns the alerts on and sends the browser back to the page", async () => {
    const token = await signUp();
    const res = await POST(press(token));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/alerts/confirm?token=${token}&done=1`);
    expect(await status()).toBe("active");
    const [sub] = await t.db.select().from(alertSubscribers);
    expect(sub!.confirmed).toBe(true);
    // Pressing again is harmless.
    expect((await POST(press(token))).headers.get("location")).toBe(`/alerts/confirm?token=${token}&done=1`);
  });

  it("refuses posts from other sites", async () => {
    const token = await signUp();
    const res = await POST(press(token, { site: "cross-site" }));
    expect(res.headers.get("location")).toBe(`/alerts/confirm?token=${token}&error=1`);
    expect(await status()).toBe("pending");
    expect((await POST(press(token, { site: "cross-site", json: true }))).status).toBe(403);
  });

  it("answers JSON when asked, including for expired and unknown links", async () => {
    const token = await signUp(new Date(Date.now() - 8 * 86_400_000));
    const expired = await POST(press(token, { json: true }));
    expect(expired.status).toBe(410);
    expect(await status()).toBe("pending");
    expect((await POST(press("A".repeat(43), { json: true }))).status).toBe(404);

    await t.db.delete(alertWatches);
    const fresh = await signUp();
    const ok = await POST(press(fresh, { json: true }));
    expect(await ok.json()).toEqual({ ok: true, status: "confirmed", repos: ["acme/app"], general: false });
  });

  it("sends a bad link back to the page, which explains it", async () => {
    const res = await POST(press("nope"));
    expect(res.headers.get("location")).toBe("/alerts/confirm?token=nope");
  });
});
