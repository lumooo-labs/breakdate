// The daily alerts job against a real (in-memory) Postgres, with the checker and Resend faked.
import { randomUUID } from "node:crypto";
import { scan, type VirtualFile } from "@breakdate/core";
import { DATA_AS_OF } from "@breakdate/data";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { alertSubscribers, alertWatches, emailLog, type Scan } from "@/lib/db/schema";
import { useTestDb } from "@/test/helpers/db";
import { pruneAlerts, runAlertsCron, type AlertsCronOptions } from "./cron";
import { clearTestEnv, mockResend, setTestEnv } from "./test-utils";

const checker = vi.hoisted(() => ({ getLatestPublicScan: vi.fn(), checkPublicRepo: vi.fn() }));
vi.mock("@/lib/checker", () => checker);

const t = useTestDb();
const DAY = 86_400_000;

const GPT4O: VirtualFile = {
  path: "app/chat.py",
  content: 'from openai import OpenAI\nclient = OpenAI()\nr = client.chat.completions.create(model="gpt-4o", messages=[])\n',
};
const GPT41: VirtualFile = {
  path: "app/summary.ts",
  content: 'const r = await openai.chat.completions.create({ model: "gpt-4.1", messages: [] });\n',
};

function fakeScan(files: VirtualFile[], createdAt: Date, id: string = randomUUID()): Scan {
  return {
    id,
    projectId: null,
    repoFullName: "acme/app",
    commitSha: "0123456789abcdef0123456789abcdef01234567",
    status: "done",
    filesScanned: files.length,
    earliestDate: null,
    breakingCount: 0,
    fixableCount: 0,
    result: scan(files, { today: createdAt.toISOString().slice(0, 10) }),
    dataAsOf: DATA_AS_OF,
    error: null,
    createdAt,
  };
}

async function seed(opts: { email?: string; kind?: "repo" | "general"; repo?: string; status?: "pending" | "active" | "stopped"; confirmed?: boolean; unsubscribed?: boolean; createdAt?: Date } = {}) {
  const email = opts.email ?? "dev@example.com";
  const [existing] = await t.db.select().from(alertSubscribers).where(eq(alertSubscribers.email, email));
  const sub =
    existing ??
    (
      await t.db
        .insert(alertSubscribers)
        .values({
          email,
          confirmed: opts.confirmed ?? true,
          unsubscribedAt: opts.unsubscribed ? new Date() : null,
          ...(opts.createdAt ? { createdAt: opts.createdAt } : {}),
        })
        .returning()
    )[0]!;
  const kind = opts.kind ?? "repo";
  const repo = kind === "repo" ? (opts.repo ?? "acme/app") : null;
  const [watch] = await t.db
    .insert(alertWatches)
    .values({ subscriberId: sub.id, kind, repoFullName: repo, target: repo ? `repo:${repo.toLowerCase()}` : "general", status: opts.status ?? "active" })
    .returning();
  return { sub, watch: watch! };
}

const at = (iso: string) => new Date(`${iso}T07:00:00Z`);
const run = (now: Date, extra: AlertsCronOptions = {}) => runAlertsCron({ now, sendDelayMs: 0, ...extra });

/** Serve a scan made the day before `now` unless a scan is given. */
function serve(files: VirtualFile[] | (() => Scan | null)) {
  checker.getLatestPublicScan.mockImplementation(async () => (typeof files === "function" ? files() : null));
  return files;
}

beforeEach(() => {
  setTestEnv();
  checker.getLatestPublicScan.mockReset();
  checker.checkPublicRepo.mockReset();
  checker.checkPublicRepo.mockResolvedValue({ ok: false, reason: "error", message: "not in tests" });
});
afterEach(() => clearTestEnv());

describe("countdown thresholds", () => {
  it("sends the 30, 7 and 1 day emails exactly once each", async () => {
    await seed();
    const resend = mockResend();
    let now = at("2026-12-22");
    serve(() => fakeScan([GPT4O], new Date(now.getTime() - DAY), "11111111-1111-4111-8111-111111111111"));

    const day = async (iso: string) => {
      now = at(iso);
      const before = resend.sent.length;
      await run(now);
      await run(now); // a second run the same day sends nothing
      return resend.sent.slice(before).map((e) => e.body.subject);
    };

    expect(await day("2026-12-22")).toEqual(["acme/app breaks in 23 days (14 Jan 2027)"]);
    expect(await day("2026-12-23")).toEqual([]);
    expect(await day("2027-01-06")).toEqual([]);
    expect(await day("2027-01-07")).toEqual(["acme/app breaks in 7 days (14 Jan 2027)"]);
    expect(await day("2027-01-08")).toEqual([]);
    expect(await day("2027-01-13")).toEqual(["acme/app breaks tomorrow (14 Jan 2027)"]);
    expect(await day("2027-01-14")).toEqual([]);

    const logs = await t.db.select().from(emailLog);
    expect(logs.map((l) => l.dedupeKey).sort()).toEqual(["t:2027-01-14:1", "t:2027-01-14:30", "t:2027-01-14:7"]);
    expect(logs.every((l) => l.status === "sent" && l.kind === "countdown")).toBe(true);
    const [watch] = await t.db.select().from(alertWatches);
    expect(watch!.sentThresholds).toEqual(["2027-01-14:1", "2027-01-14:30", "2027-01-14:7"]);
  });

  it("puts the unsubscribe link and the one-click headers in every alert", async () => {
    await seed();
    const resend = mockResend();
    serve(() => fakeScan([GPT4O], at("2026-12-21")));
    await run(at("2026-12-22"));
    const email = resend.sent[0]!;
    expect(email.body.to).toEqual(["dev@example.com"]);
    expect(email.body.text).toMatch(/Stop alerts for acme\/app \(http:\/\/localhost:3000\/alerts\/unsubscribe\?token=[A-Za-z0-9_-]{43}\)/);
    expect(email.body.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect(email.headers["Idempotency-Key"]).toMatch(/^alert-/);
  });

  it("is safe when two runs overlap", async () => {
    await seed();
    const resend = mockResend();
    serve(() => fakeScan([GPT4O], at("2026-12-21"), "22222222-2222-4222-8222-222222222222"));
    await Promise.all([run(at("2026-12-22")), run(at("2026-12-22"))]);
    expect(resend.sent).toHaveLength(1);
  });

  it("sends nothing to pending, stopped or unsubscribed watches", async () => {
    await seed({ email: "pending@example.com", status: "pending", confirmed: false });
    await seed({ email: "stopped@example.com", status: "stopped" });
    await seed({ email: "gone@example.com", unsubscribed: true });
    const resend = mockResend();
    serve(() => fakeScan([GPT4O], at("2026-12-21")));
    const summary = await run(at("2026-12-22"));
    expect(resend.sent).toHaveLength(0);
    expect(summary.repos).toBe(0);
  });
});

describe("new findings", () => {
  it("records a baseline first, then emails when a later check finds new breaking lines", async () => {
    await seed();
    const resend = mockResend();
    let current = fakeScan([GPT4O], at("2026-12-21"), "33333333-3333-4333-8333-333333333333");
    serve(() => current);

    await run(at("2026-12-22")); // the 30-day threshold, and the baseline
    expect(resend.sent.map((e) => e.body.subject)).toEqual(["acme/app breaks in 23 days (14 Jan 2027)"]);

    current = fakeScan([GPT4O], at("2026-12-23"), "44444444-4444-4444-8444-444444444444"); // same lines, new scan
    await run(at("2026-12-24"));
    expect(resend.sent).toHaveLength(1);

    current = fakeScan([GPT4O, GPT41], at("2026-12-28"), "55555555-5555-4555-8555-555555555555");
    await run(at("2026-12-29"));
    await run(at("2026-12-29"));
    expect(resend.sent).toHaveLength(2);
    expect(resend.sent[1]!.body.subject).toBe("New breaking lines in acme/app");
    expect(resend.sent[1]!.body.text).toContain("found 1 new line that will stop working");
    const kinds = (await t.db.select().from(emailLog)).map((l) => l.kind).sort();
    expect(kinds).toEqual(["countdown", "new-findings"]);
  });
});

describe("rescans", () => {
  it("rescans with checkPublicRepo when the newest scan is 7 or more days old, and uses the result", async () => {
    await seed();
    mockResend();
    serve(() => fakeScan([GPT4O], at("2026-12-10")));
    const fresh = fakeScan([GPT4O, GPT41], at("2026-12-22"));
    checker.checkPublicRepo.mockResolvedValue({ ok: true, scanId: fresh.id, repo: "acme/app", commitSha: fresh.commitSha, result: fresh.result });
    const summary = await run(at("2026-12-22"));
    expect(checker.checkPublicRepo).toHaveBeenCalledTimes(1);
    expect(checker.checkPublicRepo).toHaveBeenCalledWith("acme/app", { force: true, ip: "cron:alerts", origin: "cron" });
    expect(summary.rescans).toBe(1);
    const [watch] = await t.db.select().from(alertWatches);
    expect(watch!.lastScanId).toBe(fresh.id);
  });

  it("does not rescan a fresh scan, and looks at each repo once for many watchers", async () => {
    await seed({ email: "a@example.com" });
    await seed({ email: "b@example.com", repo: "ACME/app" });
    const resend = mockResend();
    serve(() => fakeScan([GPT4O], at("2026-12-20")));
    const summary = await run(at("2026-12-22"));
    expect(checker.checkPublicRepo).not.toHaveBeenCalled();
    expect(checker.getLatestPublicScan).toHaveBeenCalledTimes(1);
    expect(summary.repos).toBe(1);
    expect(resend.sent.map((e) => e.body.to[0]).sort()).toEqual(["a@example.com", "b@example.com"]);
  });

  it("counts a repo with no usable scan and moves on", async () => {
    await seed();
    const resend = mockResend();
    serve(() => null);
    checker.checkPublicRepo.mockResolvedValue({ ok: false, reason: "not-found", message: "No such repo" });
    const summary = await run(at("2026-12-22"));
    expect(summary).toMatchObject({ unreadable: 1, rescans: 1, rescanFailures: 1 });
    expect(resend.sent).toHaveLength(0);
  });
});

describe("weekly digest", () => {
  it("goes to general watchers on Mondays, once, and not on other days", async () => {
    await seed({ kind: "general" });
    await seed({ email: "late@example.com", kind: "general" });
    const resend = mockResend();
    serve(() => null);

    expect((await run(at("2026-12-24"))).digests).toBe(0); // a Thursday, 3 days after Monday
    const monday = await run(at("2026-12-28"));
    expect(monday.digests).toBe(2);
    expect((await run(at("2026-12-28"))).digests).toBe(0);
    expect((await run(at("2026-12-29"))).digests).toBe(0);
    expect(resend.sent).toHaveLength(2);
    expect(resend.sent[0]!.body.subject).toMatch(/^The Switch List, week of 28 Dec 2026: \d+ changes? in the next 30 days$/);
    expect(resend.sent[0]!.body.text).toContain("Stop the weekly Switch List");
    const watches = await t.db.select().from(alertWatches);
    expect(watches.every((w) => w.lastDigestOn === "2026-12-28")).toBe(true);
  });

  it("finishes a capped Monday list on Tuesday", async () => {
    await seed({ email: "a@example.com", kind: "general" });
    await seed({ email: "b@example.com", kind: "general" });
    const resend = mockResend();
    serve(() => null);
    const monday = await run(at("2026-12-28"), { maxEmails: 1 });
    expect(monday).toMatchObject({ digests: 1, more: true });
    const tuesday = await run(at("2026-12-29"));
    expect(tuesday.digests).toBe(1);
    expect(new Set(resend.sent.map((e) => e.body.to[0])).size).toBe(2);
  });
});

describe("delivery problems", () => {
  it("sends nothing and records nothing when the email keys are missing", async () => {
    setTestEnv({ RESEND_API_KEY: undefined });
    await seed();
    await seed({ email: "weekly@example.com", kind: "general" });
    const resend = mockResend();
    serve(() => fakeScan([GPT4O], at("2026-12-27")));
    const summary = await run(at("2026-12-28"));
    expect(summary.skipped).toBe("email-not-configured");
    expect(resend.fn).not.toHaveBeenCalled();
    expect(checker.getLatestPublicScan).not.toHaveBeenCalled();
    expect(await t.db.select().from(emailLog)).toHaveLength(0);
  });

  it("stops on a provider rate limit and sends the alert on the next run", async () => {
    await seed();
    const resend = mockResend((n) => (n === 1 ? 429 : 200));
    serve(() => fakeScan([GPT4O], at("2026-12-21")));
    const first = await run(at("2026-12-22"));
    expect(first).toMatchObject({ countdown: 0, failed: 1, more: true });
    expect(await t.db.select().from(emailLog)).toHaveLength(0);
    const second = await run(at("2026-12-22"));
    expect(second.countdown).toBe(1);
    expect(resend.sent).toHaveLength(1);
  });

  it("does not retry an address the provider refused", async () => {
    await seed();
    const resend = mockResend(() => 422);
    serve(() => fakeScan([GPT4O], at("2026-12-21")));
    await run(at("2026-12-22"));
    await run(at("2026-12-22"));
    expect(resend.calls).toHaveLength(1);
    const [log] = await t.db.select().from(emailLog);
    expect(log).toMatchObject({ status: "failed", error: "rejected" });
  });
});

describe("pruneAlerts", () => {
  it("deletes addresses that never confirmed after 30 days and old log rows, and keeps the rest", async () => {
    await seed({ email: "old@example.com", status: "pending", confirmed: false, createdAt: new Date("2026-11-01T00:00:00Z") });
    await seed({ email: "new@example.com", status: "pending", confirmed: false, createdAt: new Date("2026-12-20T00:00:00Z") });
    await seed({ email: "kept@example.com", createdAt: new Date("2026-01-01T00:00:00Z") });
    const { sub, watch } = await seed({ email: "logged@example.com" });
    await t.db.insert(emailLog).values([
      { subscriberId: sub.id, watchId: watch.id, kind: "digest", dedupeKey: "d:2025-10-06", status: "sent", createdAt: new Date("2025-10-06T07:00:00Z") },
      { subscriberId: sub.id, watchId: watch.id, kind: "digest", dedupeKey: "d:2026-12-14", status: "sent", createdAt: new Date("2026-12-14T07:00:00Z") },
    ]);
    expect(await pruneAlerts(at("2026-12-22"))).toBe(1);
    const left = (await t.db.select().from(alertSubscribers)).map((s) => s.email).sort();
    expect(left).toEqual(["kept@example.com", "logged@example.com", "new@example.com"]);
    expect((await t.db.select().from(emailLog)).map((l) => l.dedupeKey)).toEqual(["d:2026-12-14"]);
  });
});
