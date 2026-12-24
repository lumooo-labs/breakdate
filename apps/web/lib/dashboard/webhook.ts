// GitHub App webhooks: signature check and event handling. Owner: web-dashboard.
//
// Handled: installation (created, deleted, suspend, unsuspend, new_permissions_accepted),
// installation_repositories (added, removed), pull_request (closed, reopened) for fix pull
// request status, and, when the app subscribes to them (they need the "Members: read" organisation
// permission), organization (member_removed) and member (removed), which drop a person's
// installation link or mark their project paused at once. Those two only speed things up: every
// scan, prepared fix and pull request checks the person's access with their own token anyway
// (lib/dashboard/access.ts). Everything else is acknowledged and ignored. Handlers are idempotent, and the
// route records each X-GitHub-Delivery id so a redelivery is not handled twice.
import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { and, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { fixPrs, githubWebhookDeliveries, installations, projectAccess, projects, userInstallations, users } from "@/lib/db/schema";
import type { GhInstallation } from "@/lib/github/types";
import { linkUserToInstallations, toInstallationInput, upsertInstallations } from "./installations";

/** GitHub caps webhook payloads at 25 MB. */
export const MAX_WEBHOOK_BYTES = 25 * 1024 * 1024;

/**
 * True when `header` is "sha256=" plus the HMAC-SHA256 of the exact raw body with `secret`.
 * Compared in constant time. Anything malformed is false.
 */
export function verifyWebhookSignature(secret: string, rawBody: Uint8Array, header: string | null | undefined): boolean {
  if (!secret || typeof header !== "string") return false;
  const m = /^sha256=([0-9a-f]{64})$/i.exec(header.trim());
  if (!m) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest();
  const given = Buffer.from(m[1]!, "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** True if this delivery id was handled before. */
export async function deliverySeen(deliveryId: string): Promise<boolean> {
  const rows = await getDb()
    .select({ id: githubWebhookDeliveries.deliveryId })
    .from(githubWebhookDeliveries)
    .where(eq(githubWebhookDeliveries.deliveryId, deliveryId))
    .limit(1);
  return rows.length > 0;
}

/** Remember a handled delivery. Prunes records older than 30 days on about 1 call in 100. */
export async function recordDelivery(deliveryId: string, event: string, random: () => number = Math.random): Promise<void> {
  const db = getDb();
  await db.insert(githubWebhookDeliveries).values({ deliveryId, event: event.slice(0, 64) }).onConflictDoNothing();
  if (random() < 0.01) {
    await db.delete(githubWebhookDeliveries).where(lt(githubWebhookDeliveries.receivedAt, new Date(Date.now() - 30 * 86_400_000)));
  }
}

type Payload = Record<string, unknown>;

const num = (v: unknown): number | null => (typeof v === "number" && Number.isSafeInteger(v) ? v : null);
const obj = (v: unknown): Payload | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Payload) : null);

function repoIds(list: unknown): number[] {
  if (!Array.isArray(list)) return [];
  return list.map((r) => num(obj(r)?.id)).filter((n): n is number => n !== null);
}

export type WebhookOutcome = "handled" | "ignored";

/** Apply one webhook event. Returns "ignored" for events and actions Breakdate does not use. */
export async function handleWebhookEvent(event: string, payload: Payload): Promise<WebhookOutcome> {
  const action = typeof payload.action === "string" ? payload.action : "";
  switch (event) {
    case "installation":
      return handleInstallation(action, payload);
    case "installation_repositories":
      return handleInstallationRepositories(action, payload);
    case "pull_request":
      return handlePullRequest(action, payload);
    case "organization":
      return handleOrganization(action, payload);
    case "member":
      return handleMember(action, payload);
    default:
      return "ignored";
  }
}

async function handleInstallation(action: string, payload: Payload): Promise<WebhookOutcome> {
  const raw = obj(payload.installation) as GhInstallation | null;
  const id = num(raw?.id);
  if (id === null) return "ignored";
  const db = getDb();
  if (action === "deleted") {
    // Cascades to user_installations; projects keep their history with installation_id set to null.
    await db.delete(installations).where(eq(installations.id, id));
    return "handled";
  }
  if (action === "suspend" || action === "unsuspend") {
    const input = toInstallationInput(raw);
    if (input) await upsertInstallations([{ ...input, suspended: action === "suspend" }]);
    else await db.update(installations).set({ suspended: action === "suspend", updatedAt: new Date() }).where(eq(installations.id, id));
    return "handled";
  }
  if (action === "created" || action === "new_permissions_accepted") {
    const input = toInstallationInput(raw);
    if (!input) return "ignored";
    await upsertInstallations([input]);
    // The person who installed the app can use it. Others are linked when they sync (/api/github/setup).
    const senderId = num(obj(payload.sender)?.id);
    if (action === "created" && senderId !== null) {
      const [user] = await db.select({ id: users.id }).from(users).where(eq(users.githubId, senderId)).limit(1);
      if (user) await linkUserToInstallations(user.id, [id]);
    }
    return "handled";
  }
  return "ignored";
}

async function handleInstallationRepositories(action: string, payload: Payload): Promise<WebhookOutcome> {
  const input = toInstallationInput(obj(payload.installation) as GhInstallation | null);
  if (!input) return "ignored";
  const db = getDb();
  await upsertInstallations([input]);
  if (action === "removed") {
    const ids = repoIds(payload.repositories_removed);
    if (ids.length) {
      await db
        .update(projects)
        .set({ installationId: null })
        .where(and(eq(projects.installationId, input.id), inArray(projects.repoId, ids)));
    }
    return "handled";
  }
  if (action === "added") {
    const ids = repoIds(payload.repositories_added);
    if (ids.length) {
      // Re-attach projects that lost access earlier, for users linked to this installation. The link
      // may be stale; that is fine, because every use checks the person's access live first.
      await db
        .update(projects)
        .set({ installationId: input.id })
        .where(
          and(
            isNull(projects.installationId),
            inArray(projects.repoId, ids),
            inArray(
              projects.userId,
              db.select({ id: userInstallations.userId }).from(userInstallations).where(eq(userInstallations.installationId, input.id)),
            ),
          ),
        );
    }
    return "handled";
  }
  return "ignored";
}

async function handlePullRequest(action: string, payload: Payload): Promise<WebhookOutcome> {
  if (action !== "closed" && action !== "reopened") return "ignored";
  const pr = obj(payload.pull_request);
  const repoId = num(obj(payload.repository)?.id);
  const number = num(pr?.number) ?? num(payload.number);
  if (!pr || repoId === null || number === null) return "ignored";
  const status = action === "reopened" ? "open" : pr.merged === true ? "merged" : "closed";
  const rows = await getDb()
    .update(fixPrs)
    .set({ status, updatedAt: sql`now()`, closedAt: status === "open" ? null : new Date() })
    .where(and(eq(fixPrs.repoId, repoId), eq(fixPrs.number, number)))
    .returning({ id: fixPrs.id });
  // Pull requests Breakdate did not open are not in the table.
  return rows.length ? "handled" : "ignored";
}

/** Mark these projects paused for the pages until the next live access check. */
async function markNoAccess(projectIds: string[]): Promise<void> {
  if (projectIds.length === 0) return;
  const now = new Date();
  await getDb()
    .insert(projectAccess)
    .values(projectIds.map((projectId) => ({ projectId, status: "no-access" as const, checkedAt: now })))
    .onConflictDoUpdate({ target: projectAccess.projectId, set: { status: "no-access", checkedAt: now } });
}

/** A person left or was removed from an organisation the app is installed on. */
async function handleOrganization(action: string, payload: Payload): Promise<WebhookOutcome> {
  if (action !== "member_removed") return "ignored";
  const installationId = num(obj(payload.installation)?.id);
  const githubId = num(obj(obj(payload.membership)?.user)?.id);
  if (installationId === null || githubId === null) return "ignored";
  const db = getDb();
  const [user] = await db.select({ id: users.id }).from(users).where(eq(users.githubId, githubId)).limit(1);
  if (!user) return "handled";
  await db.delete(userInstallations).where(and(eq(userInstallations.userId, user.id), eq(userInstallations.installationId, installationId)));
  const rows = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.userId, user.id), eq(projects.installationId, installationId)));
  await markNoAccess(rows.map((r) => r.id));
  return "handled";
}

/** A collaborator was removed from one repo. */
async function handleMember(action: string, payload: Payload): Promise<WebhookOutcome> {
  if (action !== "removed") return "ignored";
  const githubId = num(obj(payload.member)?.id);
  const repoId = num(obj(payload.repository)?.id);
  if (githubId === null || repoId === null) return "ignored";
  const db = getDb();
  const [user] = await db.select({ id: users.id }).from(users).where(eq(users.githubId, githubId)).limit(1);
  if (!user) return "handled";
  const rows = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.userId, user.id), eq(projects.repoId, repoId)));
  await markNoAccess(rows.map((r) => r.id));
  return "handled";
}
