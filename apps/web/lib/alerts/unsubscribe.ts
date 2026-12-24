// Unsubscribing with the token from an alert email. Owner: web-alerts.
// Each email has its own token (hashed in email_log), so links in old emails keep working.
// scope "watch" stops the alerts that email was about; "all" stops every email to the address.
import "server-only";
import { and, eq, isNull, ne } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { alertSubscribers, alertWatches, emailLog, type WatchKind } from "@/lib/db/schema";
import { count } from "@/lib/metrics";
import { hashToken, isTokenShape } from "./tokens";

export interface UnsubscribeInfo {
  /** What the email was about. Null if its watch no longer exists. */
  kind: WatchKind | null;
  repo: string | null;
  /** True while that watch still sends email. */
  watchActive: boolean;
  /** True when the address has stopped all email. */
  allStopped: boolean;
}

interface Found {
  subscriberId: string;
  watchId: string | null;
  info: UnsubscribeInfo;
}

async function find(token: unknown): Promise<Found | null> {
  if (!isTokenShape(token)) return null;
  const db = getDb();
  const [row] = await db
    .select({
      subscriberId: emailLog.subscriberId,
      watchId: emailLog.watchId,
      kind: alertWatches.kind,
      repo: alertWatches.repoFullName,
      status: alertWatches.status,
      unsubscribedAt: alertSubscribers.unsubscribedAt,
    })
    .from(emailLog)
    .innerJoin(alertSubscribers, eq(emailLog.subscriberId, alertSubscribers.id))
    .leftJoin(alertWatches, eq(emailLog.watchId, alertWatches.id))
    .where(eq(emailLog.unsubscribeTokenHash, hashToken(token)))
    .limit(1);
  if (!row) return null;
  const allStopped = row.unsubscribedAt !== null;
  return {
    subscriberId: row.subscriberId,
    watchId: row.watchId,
    info: {
      kind: row.kind ?? null,
      repo: row.repo ?? null,
      watchActive: row.status === "active" && !allStopped,
      allStopped,
    },
  };
}

/** What an unsubscribe link points at, without changing anything. Null for an unknown token. */
export async function findUnsubscribe(token: unknown): Promise<UnsubscribeInfo | null> {
  return (await find(token))?.info ?? null;
}

/** Stop the email this token came from ("watch") or every email to the address ("all"). */
export async function unsubscribeByToken(
  token: unknown,
  scope: "watch" | "all",
  opts: { now?: Date } = {},
): Promise<UnsubscribeInfo | null> {
  const found = await find(token);
  if (!found) return null;
  const db = getDb();
  const now = opts.now ?? new Date();
  const stop = { status: "stopped" as const, stoppedAt: now, confirmTokenHash: null, updatedAt: now };
  let changed = false;

  if (scope === "watch" && found.watchId) {
    const rows = await db
      .update(alertWatches)
      .set(stop)
      .where(and(eq(alertWatches.id, found.watchId), ne(alertWatches.status, "stopped")))
      .returning({ id: alertWatches.id });
    changed = rows.length > 0;
  } else {
    const subs = await db
      .update(alertSubscribers)
      .set({ unsubscribedAt: now, updatedAt: now })
      .where(and(eq(alertSubscribers.id, found.subscriberId), isNull(alertSubscribers.unsubscribedAt)))
      .returning({ id: alertSubscribers.id });
    const watches = await db
      .update(alertWatches)
      .set(stop)
      .where(and(eq(alertWatches.subscriberId, found.subscriberId), ne(alertWatches.status, "stopped")))
      .returning({ id: alertWatches.id });
    changed = subs.length > 0 || watches.length > 0;
  }
  if (changed) await count("alert_unsubscribed");
  return (await find(token))?.info ?? null;
}
