import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/github/installation", () => ({ getInstallationToken: vi.fn(async (id: number) => `inst-${id}`) }));

import { POST as alertsRoute } from "@/app/api/projects/[id]/alerts/route";
import { giveSubscription } from "@/lib/billing/test-helpers";
import { projectAccess, projectAlerts, scans } from "@/lib/db/schema";
import type { EmailMessage, SendResult } from "@/lib/email/send";
import { useTestDb } from "@/test/helpers/db";
import { projectAlertEmail, sendProjectAlerts } from "./alerts";
import { scanProject } from "./scan";
import { fakeGitHub } from "./testing/fake-github";
import { clearTestEnv, cookieFor, formPost, location, makeInstallation, makeProject, makeUser, params, setTestEnv } from "./testing/fixtures";

const t = useTestDb();
const CHAT = 'from openai import OpenAI\nclient = OpenAI()\nclient.chat.completions.create(model="gpt-4o", messages=[])\n';
// 23 days before 14 Jan 2027: the 30 day threshold applies.
const NOW = new Date("2026-12-22T08:00:00Z");

beforeEach(() => setTestEnv());
afterEach(() => {
  clearTestEnv();
  vi.unstubAllGlobals();
});

function outbox(result: SendResult = { sent: true, id: "m1" }) {
  const sent: EmailMessage[] = [];
  const send = vi.fn(async (m: EmailMessage) => {
    sent.push(m);
    return result;
  });
  return { sent, send };
}

async function scannedProject(opts: { private?: boolean; email?: string | null; files?: Record<string, string> } = {}) {
  const user = await makeUser(t.db, "owner", { email: opts.email === undefined ? "owner@example.com" : opts.email });
  await makeInstallation(t.db, 77, "acme", [user.id]);
  const p = await makeProject(t.db, { userId: user.id, repoFullName: "acme/app", repoId: 9, installationId: 77, private: Boolean(opts.private) });
  vi.stubGlobal("fetch", fakeGitHub({ repos: [{ id: 9, fullName: "acme/app", private: Boolean(opts.private), files: opts.files ?? { "app.py": CHAT } }] }).fetch);
  return { user, p };
}

describe("sendProjectAlerts", () => {
  it("sends the 30 day countdown once to the account email, with links to the project, not the public checker", async () => {
    const { p } = await scannedProject();
    await scanProject(p.id, { today: "2026-12-22", now: () => NOW });
    const box = outbox();
    const first = await sendProjectAlerts({ now: NOW, send: box.send, sendDelayMs: 0 });
    expect(first).toMatchObject({ evaluated: 1, sent: 1, failed: 0 });
    const mail = box.sent[0]!;
    expect(mail.to).toBe("owner@example.com");
    expect(mail.subject).toBe("acme/app breaks in 23 days (14 Jan 2027)");
    expect(mail.text).toContain(`/app/projects/${p.id}`);
    expect(mail.text).toContain(`/app/projects/${p.id}/fix`);
    expect(mail.text).toContain(`/app/projects/${p.id}#alerts`);
    expect(mail.text).toContain("Official.");
    expect(mail.text).not.toContain("/check?repo=");
    expect(mail.text).not.toMatch(/[\u2013\u2014]/);
    expect(mail.idempotencyKey).toBe(`project-alert-${p.id}-2027-01-14:30`);

    // Same day: already evaluated. Next day: the 30 day threshold was sent, nothing new.
    expect(await sendProjectAlerts({ now: NOW, send: box.send, sendDelayMs: 0 })).toMatchObject({ evaluated: 0, sent: 0 });
    expect(await sendProjectAlerts({ now: new Date("2026-12-23T08:00:00Z"), send: box.send, sendDelayMs: 0 })).toMatchObject({ evaluated: 1, sent: 0 });
    // Seven days before: the 7 day email.
    const seven = await sendProjectAlerts({ now: new Date("2027-01-07T08:00:00Z"), send: box.send, sendDelayMs: 0 });
    expect(seven.sent).toBe(1);
    expect(box.sent[1]!.subject).toBe("acme/app breaks in 7 days (14 Jan 2027)");
  });

  it("emails about new breaking lines found by a newer scan", async () => {
    const { p } = await scannedProject({ files: { "app.py": CHAT } });
    const early = new Date("2026-11-01T08:00:00Z");
    await scanProject(p.id, { today: "2026-11-01", now: () => early });
    const box = outbox();
    // 74 days out: no threshold. The first evaluation only sets the baseline.
    expect(await sendProjectAlerts({ now: early, send: box.send, sendDelayMs: 0 })).toMatchObject({ evaluated: 1, sent: 0 });
    vi.stubGlobal(
      "fetch",
      fakeGitHub({ repos: [{ id: 9, fullName: "acme/app", files: { "app.py": CHAT, "b.py": CHAT.replace("gpt-4o", "gpt-4o-mini") } }] }).fetch,
    );
    const later = new Date("2026-11-08T08:00:00Z");
    await scanProject(p.id, { today: "2026-11-08", now: () => later });
    const res = await sendProjectAlerts({ now: later, send: box.send, sendDelayMs: 0 });
    expect(res.sent).toBe(1);
    expect(box.sent[0]!.subject).toBe("New breaking lines in acme/app");
    expect(box.sent[0]!.text).toContain("found 1 new line");
  });

  it("sends nothing when emails are off, there is no email, access failed, or no plan covers a private repo", async () => {
    const box = outbox();
    const { p } = await scannedProject();
    await scanProject(p.id, { today: "2026-12-22", now: () => NOW });

    await t.db.insert(projectAlerts).values({ projectId: p.id, emailOff: true });
    expect(await sendProjectAlerts({ now: NOW, send: box.send, sendDelayMs: 0 })).toMatchObject({ evaluated: 0, sent: 0 });
    await t.db.update(projectAlerts).set({ emailOff: false });

    await t.db.update(projectAccess).set({ status: "no-access" }).where(eq(projectAccess.projectId, p.id));
    expect(await sendProjectAlerts({ now: NOW, send: box.send, sendDelayMs: 0 })).toMatchObject({ evaluated: 1, sent: 0 });
    expect(box.send).not.toHaveBeenCalled();
  });

  it("covers private repos on Care, and skips them without a plan", async () => {
    const box = outbox();
    const { user, p } = await scannedProject({ private: true });
    await giveSubscription(t.db, user.id, { plan: "care" });
    await scanProject(p.id, { today: "2026-12-22", now: () => NOW });
    expect((await sendProjectAlerts({ now: NOW, send: box.send, sendDelayMs: 0 })).sent).toBe(1);

    // Plan ended: a scan from before still exists, but no email goes out for the private repo.
    const other = await makeUser(t.db, "free", { email: "free@example.com" });
    const q = await makeProject(t.db, { userId: other.id, repoFullName: "acme/app2", repoId: 10, installationId: 77, private: true });
    await t.db.insert(scans).values({ projectId: q.id, repoFullName: "acme/app2", status: "done", result: (await t.db.select().from(scans))[0]!.result });
    const res = await sendProjectAlerts({ now: NOW, send: box.send, sendDelayMs: 0 });
    expect(res).toMatchObject({ evaluated: 1, sent: 0 });
  });

  it("releases the day's claim when the provider is down, so the next run tries again", async () => {
    const { p } = await scannedProject();
    await scanProject(p.id, { today: "2026-12-22", now: () => NOW });
    const down = outbox({ sent: false, reason: "error" });
    expect(await sendProjectAlerts({ now: NOW, send: down.send, sendDelayMs: 0 })).toMatchObject({ sent: 0, failed: 1 });
    const up = outbox();
    expect(await sendProjectAlerts({ now: NOW, send: up.send, sendDelayMs: 0 })).toMatchObject({ sent: 1 });
  });

  it("does nothing without email keys", async () => {
    expect(await sendProjectAlerts({ now: NOW })).toMatchObject({ skipped: "email-not-configured" });
  });
});

describe("projectAlertEmail", () => {
  it("labels tracker dates and has no dashes", () => {
    const mail = projectAlertEmail({
      repo: "acme/app",
      today: "2026-12-22",
      reason: "countdown",
      earliest: { date: "2027-01-14", daysLeft: 23, lines: 2 },
      groups: [{ eventId: "x", date: "2027-01-14", daysLeft: 23, title: "Vendor turns off model-x", confidence: "tracker", sourceUrl: "https://example.com/list", lines: 2 }],
      checkedOn: "2026-12-22",
      projectUrl: "https://breakdate.dev/app/projects/1",
      fixUrl: null,
      settingsUrl: "https://breakdate.dev/app/projects/1#alerts",
    });
    expect(mail.text).toContain("Reported, check vendor.");
    expect(mail.text).not.toContain("Prepare fix shows");
    expect(mail.html).toContain("Turn off emails for acme/app");
    expect(mail.text + mail.html).not.toMatch(/[\u2013\u2014]/);
  });
});

describe("POST /api/projects/[id]/alerts", () => {
  it("turns emails off and on for the owner only", async () => {
    const { user, p } = await scannedProject();
    const cookie = await cookieFor(user);
    const off = await alertsRoute(formPost(`/api/projects/${p.id}/alerts`, { email: "off" }, { cookie }), params(p.id));
    expect(location(off)).toBe(`/app/projects/${p.id}?notice=alerts-off#alerts`);
    expect((await t.db.select().from(projectAlerts))[0]!.emailOff).toBe(true);
    const on = await alertsRoute(formPost(`/api/projects/${p.id}/alerts`, { email: "on" }, { cookie }), params(p.id));
    expect(location(on)).toBe(`/app/projects/${p.id}?notice=alerts-on#alerts`);
    expect((await t.db.select().from(projectAlerts))[0]!.emailOff).toBe(false);

    const intruder = await makeUser(t.db, "intruder");
    const res = await alertsRoute(formPost(`/api/projects/${p.id}/alerts`, { email: "off" }, { cookie: await cookieFor(intruder) }), params(p.id));
    expect(location(res)).toBe("/app?error=not-found");
    expect((await t.db.select().from(projectAlerts))[0]!.emailOff).toBe(false);
  });
});
