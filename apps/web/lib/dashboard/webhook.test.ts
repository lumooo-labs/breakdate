import { createHmac } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as webhook } from "@/app/api/github/webhook/route";
import { fixPrs, githubWebhookDeliveries, installations, projectAccess, projects, userInstallations } from "@/lib/db/schema";
import { useTestDb } from "@/test/helpers/db";
import { clearTestEnv, makeInstallation, makeProject, makeUser, setTestEnv } from "./testing/fixtures";
import { verifyWebhookSignature } from "./webhook";

const t = useTestDb();
const SECRET = "webhook-secret-for-tests";

function sign(body: string, secret = SECRET) {
  return "sha256=" + createHmac("sha256", secret).update(body).digest("hex");
}

let n = 0;
function hook(event: string, payload: unknown, opts: { signature?: string | null; delivery?: string } = {}) {
  const body = JSON.stringify(payload);
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-github-event": event,
    "x-github-delivery": opts.delivery ?? `delivery-${++n}`,
  };
  const sig = opts.signature === undefined ? sign(body) : opts.signature;
  if (sig !== null) headers["x-hub-signature-256"] = sig;
  return new Request("http://localhost:3000/api/github/webhook", { method: "POST", headers, body });
}

beforeEach(() => setTestEnv({ GITHUB_APP_WEBHOOK_SECRET: SECRET }));
afterEach(() => clearTestEnv());

describe("verifyWebhookSignature", () => {
  const body = new TextEncoder().encode('{"a":1}');
  it("accepts the HMAC of the exact raw body", () => {
    expect(verifyWebhookSignature(SECRET, body, sign('{"a":1}'))).toBe(true);
  });
  it("rejects a wrong secret, a changed body, a missing or malformed header", () => {
    expect(verifyWebhookSignature(SECRET, body, sign('{"a":1}', "other"))).toBe(false);
    expect(verifyWebhookSignature(SECRET, new TextEncoder().encode('{"a":2}'), sign('{"a":1}'))).toBe(false);
    expect(verifyWebhookSignature(SECRET, body, null)).toBe(false);
    expect(verifyWebhookSignature(SECRET, body, "sha1=abc")).toBe(false);
    expect(verifyWebhookSignature(SECRET, body, "sha256=" + "0".repeat(63))).toBe(false);
    expect(verifyWebhookSignature("", body, sign('{"a":1}'))).toBe(false);
  });
});

describe("POST /api/github/webhook", () => {
  const installation = { id: 77, account: { login: "acme", id: 5, type: "Organization" } };

  it("refuses a bad or missing signature and changes nothing", async () => {
    const bad = await webhook(hook("installation", { action: "created", installation }, { signature: sign("{}", "wrong") }));
    expect(bad.status).toBe(401);
    const none = await webhook(hook("installation", { action: "created", installation }, { signature: null }));
    expect(none.status).toBe(401);
    expect(await t.db.select().from(installations)).toEqual([]);
    expect(await t.db.select().from(githubWebhookDeliveries)).toEqual([]);
  });

  it("answers 503 when the webhook secret is not set", async () => {
    clearTestEnv();
    setTestEnv();
    const res = await webhook(hook("installation", { action: "created", installation }));
    expect(res.status).toBe(503);
  });

  it("stores a new installation and links the person who installed it", async () => {
    const user = await makeUser(t.db, "installer");
    const [u] = await t.db.select().from(userInstallations);
    expect(u).toBeUndefined();
    const githubId = (await t.db.query.users.findFirst({ where: (x, { eq }) => eq(x.id, user.id) }))!.githubId;
    const res = await webhook(hook("installation", { action: "created", installation, sender: { id: githubId, login: "installer" } }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, outcome: "handled" });
    const [row] = await t.db.select().from(installations);
    expect(row).toMatchObject({ id: 77, accountLogin: "acme", accountType: "Organization", suspended: false });
    expect(await t.db.select().from(userInstallations)).toMatchObject([{ userId: user.id, installationId: 77 }]);
  });

  it("is idempotent by delivery id", async () => {
    const first = await webhook(hook("installation", { action: "created", installation }, { delivery: "same-id" }));
    expect(await first.json()).toMatchObject({ outcome: "handled" });
    await t.db.delete(installations);
    const again = await webhook(hook("installation", { action: "created", installation }, { delivery: "same-id" }));
    expect(await again.json()).toMatchObject({ ok: true, duplicate: true });
    // The second delivery was not handled again.
    expect(await t.db.select().from(installations)).toEqual([]);
    expect(await t.db.select().from(githubWebhookDeliveries)).toHaveLength(1);
  });

  it("suspends, unsuspends and deletes installations; projects keep their history", async () => {
    const user = await makeUser(t.db);
    await makeInstallation(t.db, 77, "acme", [user.id]);
    const p = await makeProject(t.db, { userId: user.id, repoFullName: "acme/app", repoId: 9, installationId: 77 });
    await webhook(hook("installation", { action: "suspend", installation: { ...installation, suspended_at: "2026-12-22T00:00:00Z" } }));
    expect((await t.db.select().from(installations))[0]!.suspended).toBe(true);
    await webhook(hook("installation", { action: "unsuspend", installation }));
    expect((await t.db.select().from(installations))[0]!.suspended).toBe(false);
    await webhook(hook("installation", { action: "deleted", installation }));
    expect(await t.db.select().from(installations)).toEqual([]);
    expect(await t.db.select().from(userInstallations)).toEqual([]);
    const [kept] = await t.db.select().from(projects).where(eq(projects.id, p.id));
    expect(kept!.installationId).toBeNull();
  });

  it("detaches removed repos and re-attaches them when added back", async () => {
    const user = await makeUser(t.db);
    await makeInstallation(t.db, 77, "acme", [user.id]);
    const p = await makeProject(t.db, { userId: user.id, repoFullName: "acme/app", repoId: 9, installationId: 77 });
    const other = await makeProject(t.db, { userId: user.id, repoFullName: "acme/other", repoId: 10, installationId: 77 });
    await webhook(hook("installation_repositories", { action: "removed", installation, repositories_removed: [{ id: 9, full_name: "acme/app" }] }));
    expect((await t.db.select().from(projects).where(eq(projects.id, p.id)))[0]!.installationId).toBeNull();
    expect((await t.db.select().from(projects).where(eq(projects.id, other.id)))[0]!.installationId).toBe(77);
    await webhook(hook("installation_repositories", { action: "added", installation, repositories_added: [{ id: 9, full_name: "acme/app" }] }));
    expect((await t.db.select().from(projects).where(eq(projects.id, p.id)))[0]!.installationId).toBe(77);
  });

  it("does not attach a project of a user who cannot use the installation", async () => {
    const stranger = await makeUser(t.db, "stranger");
    await makeInstallation(t.db, 77, "acme");
    const p = await makeProject(t.db, { userId: stranger.id, repoFullName: "acme/app", repoId: 9, installationId: null });
    await webhook(hook("installation_repositories", { action: "added", installation, repositories_added: [{ id: 9 }] }));
    expect((await t.db.select().from(projects).where(eq(projects.id, p.id)))[0]!.installationId).toBeNull();
  });

  it("marks Breakdate's fix pull requests merged or closed, and ignores other pull requests", async () => {
    const user = await makeUser(t.db);
    const p = await makeProject(t.db, { userId: user.id, repoFullName: "acme/app", repoId: 9 });
    const base = { projectId: p.id, repoId: 9, repoFullName: "acme/app", url: "https://github.com/acme/app/pull/", branch: "breakdate/fix-2026-12-22", baseBranch: "main", baseSha: "a".repeat(40), commitSha: "b".repeat(40) };
    await t.db.insert(fixPrs).values([
      { ...base, number: 12, url: base.url + "12" },
      { ...base, number: 13, url: base.url + "13", branch: "breakdate/fix-2026-12-22-2" },
    ]);
    const merged = await webhook(hook("pull_request", { action: "closed", number: 12, pull_request: { number: 12, merged: true }, repository: { id: 9 } }));
    expect(await merged.json()).toMatchObject({ outcome: "handled" });
    await webhook(hook("pull_request", { action: "closed", number: 13, pull_request: { number: 13, merged: false }, repository: { id: 9 } }));
    const unrelated = await webhook(hook("pull_request", { action: "closed", number: 99, pull_request: { number: 99, merged: true }, repository: { id: 9 } }));
    expect(await unrelated.json()).toMatchObject({ outcome: "ignored" });
    const rows = await t.db.select().from(fixPrs).orderBy(fixPrs.number);
    expect(rows.map((r) => [r.number, r.status])).toEqual([
      [12, "merged"],
      [13, "closed"],
    ]);
    expect(rows[0]!.closedAt).toBeInstanceOf(Date);
    await webhook(hook("pull_request", { action: "reopened", number: 13, pull_request: { number: 13, merged: false }, repository: { id: 9 } }));
    expect((await t.db.select().from(fixPrs).where(eq(fixPrs.number, 13)))[0]!.status).toBe("open");
  });

  it("acknowledges events it does not use", async () => {
    const res = await webhook(hook("push", { ref: "refs/heads/main" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ outcome: "ignored" });
    const opened = await webhook(hook("pull_request", { action: "opened", number: 1, pull_request: { number: 1 }, repository: { id: 9 } }));
    expect(await opened.json()).toMatchObject({ outcome: "ignored" });
  });

  it("rejects malformed headers and bodies after the signature check", async () => {
    const body = "not json";
    const res = await webhook(
      new Request("http://localhost:3000/api/github/webhook", {
        method: "POST",
        headers: { "x-github-event": "installation", "x-github-delivery": "d-1", "x-hub-signature-256": sign(body) },
        body,
      }),
    );
    expect(res.status).toBe(400);
    const noDelivery = await webhook(
      new Request("http://localhost:3000/api/github/webhook", {
        method: "POST",
        headers: { "x-github-event": "installation", "x-hub-signature-256": sign("{}") },
        body: "{}",
      }),
    );
    expect(noDelivery.status).toBe(400);
  });
});

describe("membership webhooks", () => {
  const installation = { id: 77, account: { login: "acme", id: 5, type: "Organization" } };

  it("organization member_removed drops the person's link and pauses their projects there", async () => {
    const user = await makeUser(t.db, "contractor");
    const other = await makeUser(t.db, "staff");
    await makeInstallation(t.db, 77, "acme", [user.id, other.id]);
    const p = await makeProject(t.db, { userId: user.id, repoFullName: "acme/app", repoId: 9, installationId: 77 });
    const res = await webhook(hook("organization", { action: "member_removed", installation, membership: { user: { id: user.githubId, login: "contractor" } } }));
    expect(await res.json()).toMatchObject({ outcome: "handled" });
    expect((await t.db.select().from(userInstallations)).map((l) => l.userId)).toEqual([other.id]);
    const [access] = await t.db.select().from(projectAccess).where(eq(projectAccess.projectId, p.id));
    expect(access!.status).toBe("no-access");
  });

  it("member removed pauses that person's project for the repo only", async () => {
    const user = await makeUser(t.db, "contractor");
    await makeInstallation(t.db, 77, "acme", [user.id]);
    const gone = await makeProject(t.db, { userId: user.id, repoFullName: "acme/app", repoId: 9, installationId: 77 });
    const kept = await makeProject(t.db, { userId: user.id, repoFullName: "acme/web", repoId: 10, installationId: 77 });
    await webhook(hook("member", { action: "removed", installation, member: { id: user.githubId }, repository: { id: 9, full_name: "acme/app" } }));
    const rows = await t.db.select().from(projectAccess);
    expect(rows.map((r) => [r.projectId, r.status])).toEqual([[gone.id, "no-access"]]);
    expect(rows.some((r) => r.projectId === kept.id)).toBe(false);
    expect(await t.db.select().from(userInstallations)).toHaveLength(1);
  });
});
