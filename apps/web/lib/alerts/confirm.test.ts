import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { alertSubscribers, alertWatches } from "@/lib/db/schema";
import { useTestDb } from "@/test/helpers/db";
import { confirmByToken, findConfirm } from "./confirm";
import { subscribe } from "./subscribe";
import { deliverAlert } from "./deliver";
import { clearTestEnv, confirmTokenFrom, mockResend, setTestEnv, unsubscribeTokenFrom } from "./test-utils";
import { unsubscribeByToken } from "./unsubscribe";

const t = useTestDb();
const NOW = new Date("2026-12-22T10:00:00Z");

beforeEach(() => setTestEnv());
afterEach(() => clearTestEnv());

async function signUp(repo: string | null = "acme/app", now = NOW) {
  const resend = mockResend();
  const outcome = await subscribe({ email: "dev@example.com", repo, weekly: !repo }, { now });
  expect(outcome.status).toBe("sent");
  return confirmTokenFrom(resend.sent.at(-1)!);
}

describe("findConfirm", () => {
  it("shows what a link covers and the address, without changing anything", async () => {
    const token = await signUp();
    expect(await findConfirm(token, { now: NOW })).toEqual({ status: "pending", repos: ["acme/app"], general: false, email: "dev@example.com" });
    expect(await findConfirm(token, { now: NOW })).toMatchObject({ status: "pending" });
    const [watch] = await t.db.select().from(alertWatches);
    expect(watch!.status).toBe("pending");
    const [sub] = await t.db.select().from(alertSubscribers);
    expect(sub!.confirmed).toBe(false);
  });

  it("reports already confirmed, expired and unknown links", async () => {
    const token = await signUp();
    expect((await findConfirm(token, { now: new Date(NOW.getTime() + 8 * 86_400_000) })).status).toBe("expired");
    await confirmByToken(token, { now: NOW });
    expect(await findConfirm(token, { now: NOW })).toMatchObject({ status: "already", repos: ["acme/app"] });
    expect(await findConfirm("A".repeat(43), { now: NOW })).toEqual({ status: "invalid", repos: [], general: false, email: null });
    expect((await findConfirm(undefined)).status).toBe("invalid");
  });
});

describe("confirmByToken", () => {
  it("turns the watch on and marks the address confirmed", async () => {
    const token = await signUp();
    const result = await confirmByToken(token, { now: NOW });
    expect(result).toEqual({ status: "confirmed", repos: ["acme/app"], general: false });
    const [watch] = await t.db.select().from(alertWatches);
    expect(watch).toMatchObject({ status: "active" });
    expect(watch!.confirmedAt?.toISOString()).toBe(NOW.toISOString());
    const [sub] = await t.db.select().from(alertSubscribers);
    expect(sub).toMatchObject({ confirmed: true, unsubscribedAt: null });
  });

  it("says already confirmed when the button is pressed twice", async () => {
    const token = await signUp();
    await confirmByToken(token, { now: NOW });
    expect((await confirmByToken(token, { now: NOW })).status).toBe("already");
  });

  it("refuses expired, unknown and malformed tokens", async () => {
    const token = await signUp();
    const later = new Date(NOW.getTime() + 8 * 86_400_000);
    expect((await confirmByToken(token, { now: later })).status).toBe("expired");
    expect((await confirmByToken("A".repeat(43), { now: NOW })).status).toBe("invalid");
    expect((await confirmByToken("short", { now: NOW })).status).toBe("invalid");
    expect((await confirmByToken(undefined, { now: NOW })).status).toBe("invalid");
    const [watch] = await t.db.select().from(alertWatches);
    expect(watch!.status).toBe("pending");
  });

  it("does not undo an unsubscribe when an old confirm link is opened again", async () => {
    const token = await signUp();
    await confirmByToken(token, { now: NOW });
    const [watch] = await t.db.select().from(alertWatches);
    const [sub] = await t.db.select().from(alertSubscribers);
    const resend = mockResend();
    await deliverAlert({
      subscriberId: sub!.id,
      watchId: watch!.id,
      to: sub!.email,
      kind: "countdown",
      dedupeKey: "t:2027-01-14:30",
      build: ({ unsubscribeUrl }) => ({ subject: "s", text: `Stop: ${unsubscribeUrl}`, html: "<p>s</p>" }),
    });
    await unsubscribeByToken(unsubscribeTokenFrom(resend.sent[0]!), "watch");
    expect((await confirmByToken(token, { now: NOW })).status).toBe("invalid");
    const [after] = await t.db.select().from(alertWatches).where(eq(alertWatches.id, watch!.id));
    expect(after!.status).toBe("stopped");
  });

  it("brings back an address that stopped all email once it confirms a new sign-up", async () => {
    const token = await signUp();
    await confirmByToken(token, { now: NOW });
    await t.db.update(alertSubscribers).set({ unsubscribedAt: NOW });
    await t.db.update(alertWatches).set({ status: "stopped" });
    const later = new Date(NOW.getTime() + 60 * 60_000);
    const again = await signUp("acme/app", later);
    expect((await confirmByToken(again, { now: later })).status).toBe("confirmed");
    const [sub] = await t.db.select().from(alertSubscribers);
    expect(sub!.unsubscribedAt).toBeNull();
  });
});
