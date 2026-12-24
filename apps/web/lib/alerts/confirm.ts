// Confirming a sign-up from the link in the confirm email. Owner: web-alerts.
//
// Opening the link changes nothing: the page (GET /alerts/confirm) calls findConfirm() and shows
// the address, what it turns on and a Confirm button. Only the button (POST /api/alerts/confirm)
// calls confirmByToken(). Corporate mail scanners open every link in incoming mail, so a GET that
// confirmed would let anyone sign up a company address and have the scanner finish the opt-in.
// Pressing the button again says "already confirmed" until the link expires.
import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { alertSubscribers, alertWatches, type AlertWatch } from "@/lib/db/schema";
import { count } from "@/lib/metrics";
import { hashToken, isTokenShape } from "./tokens";

export interface ConfirmResult {
  status: "confirmed" | "already" | "expired" | "invalid";
  /** Repos this link covers, "owner/name". */
  repos: string[];
  /** True when the link covers the weekly Switch List. */
  general: boolean;
}

export interface ConfirmInfo {
  /** pending: the button would turn these on now. */
  status: "pending" | "already" | "expired" | "invalid";
  repos: string[];
  general: boolean;
  /** The address the confirm email went to. Only set for a known token. */
  email: string | null;
}

const INVALID: ConfirmResult = { status: "invalid", repos: [], general: false };

interface Lookup {
  status: ConfirmInfo["status"];
  repos: string[];
  general: boolean;
  email: string | null;
  pending: AlertWatch[];
}

async function lookup(token: unknown, now: Date): Promise<Lookup | null> {
  if (!isTokenShape(token)) return null;
  const rows = await getDb()
    .select({ watch: alertWatches, email: alertSubscribers.email })
    .from(alertWatches)
    .innerJoin(alertSubscribers, eq(alertWatches.subscriberId, alertSubscribers.id))
    .where(eq(alertWatches.confirmTokenHash, hashToken(token)));
  if (rows.length === 0) return null;

  const watches = rows.map((r) => r.watch);
  const repos = watches.flatMap((w) => (w.kind === "repo" && w.repoFullName ? [w.repoFullName] : [])).sort();
  const general = watches.some((w) => w.kind === "general");
  const email = rows[0]!.email;
  const pending = watches.filter((w) => w.status === "pending");
  if (pending.length === 0) {
    return watches.every((w) => w.status === "active")
      ? { status: "already", repos, general, email, pending }
      : null;
  }
  if (pending.some((w) => !w.confirmExpiresAt || w.confirmExpiresAt.getTime() <= now.getTime())) {
    return { status: "expired", repos, general, email, pending };
  }
  return { status: "pending", repos, general, email, pending };
}

/** What a confirm link covers, without changing anything. Safe for GET. */
export async function findConfirm(token: unknown, opts: { now?: Date } = {}): Promise<ConfirmInfo> {
  const found = await lookup(token, opts.now ?? new Date());
  if (!found) return { status: "invalid", repos: [], general: false, email: null };
  return { status: found.status, repos: found.repos, general: found.general, email: found.email };
}

/** Turns on the watches a confirm link covers. Call only from a POST. */
export async function confirmByToken(token: unknown, opts: { now?: Date } = {}): Promise<ConfirmResult> {
  const now = opts.now ?? new Date();
  const found = await lookup(token, now);
  if (!found) return INVALID;
  const { repos, general } = found;
  if (found.status !== "pending") return { status: found.status, repos, general };

  const subscriberId = found.pending[0]!.subscriberId;
  await getDb().transaction(async (tx) => {
    await tx
      .update(alertWatches)
      .set({ status: "active", confirmedAt: now, stoppedAt: null, updatedAt: now })
      .where(and(inArray(alertWatches.id, found.pending.map((r) => r.id)), eq(alertWatches.status, "pending")));
    await tx
      .update(alertSubscribers)
      .set({
        confirmed: true,
        confirmedAt: sql`coalesce(${alertSubscribers.confirmedAt}, ${now.toISOString()}::timestamptz)`,
        unsubscribedAt: null,
        updatedAt: now,
      })
      .where(eq(alertSubscribers.id, subscriberId));
  });
  await count("alert_confirmed");
  return { status: "confirmed", repos, general };
}
