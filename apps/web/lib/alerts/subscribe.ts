// Sign-up and double opt-in. Owner: web-alerts.
//
// - One subscriber row per address. Each thing they watch is its own watch row and needs its own
//   confirmation, even when the address confirmed something before. So nobody can add alerts to
//   someone else's inbox.
// - The route answers before subscribe() runs and shows the same message for every outcome, so
//   neither the answer nor its timing says whether an address is already signed up.
// - Throttles per address: the same request within 10 minutes keeps the earlier link, and at most
//   5 confirm emails go to one address in 24 hours.
// - Site-wide cap: at most CONFIRM_CAP_PER_HOUR confirm emails an hour and CONFIRM_CAP_PER_DAY in
//   24 hours, to every address together. Past that, sign-ups are refused for a while and the owner
//   gets one note (noteConfirmCap). This bounds how much mail anyone can make us send to strangers.
import "server-only";
import { and, eq, gte, inArray, ne, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { alertSubscribers, alertWatches, emailLog, type WatchKind } from "@/lib/db/schema";
import { env } from "@/lib/env";
import { sendEmail, type SendResult } from "@/lib/email/send";
import { capNoticeEmail } from "@/lib/email/templates/cap-notice";
import { confirmEmail } from "@/lib/email/templates/confirm";
import { count } from "@/lib/metrics";
import { rateLimit } from "@/lib/rate-limit";
import { newToken } from "./tokens";
import { confirmUrl } from "./urls";
import type { SubscribeFields } from "./validate";

export const CONFIRM_VALID_DAYS = 7;
export const CONFIRM_RESEND_MINUTES = 10;
export const MAX_CONFIRMS_PER_DAY = 5;
/** Sign-ups allowed per IP address per hour (POST /api/alerts/subscribe). */
export const SUBSCRIBE_LIMIT_PER_HOUR = 10;
/** Confirm emails to all addresses together in the last hour. */
export const CONFIRM_CAP_PER_HOUR = 100;
/** Confirm emails to all addresses together in the last 24 hours. */
export const CONFIRM_CAP_PER_DAY = 500;

const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

export type ConfirmCap = "hour" | "day";

export type SubscribeOutcome =
  | { status: "sent" }
  /** Everything asked for is already active. Nothing was sent. */
  | { status: "already" }
  /** A confirm email went out recently. Nothing was sent. */
  | { status: "throttled" }
  /** The site-wide cap on confirm emails is reached. Nothing was stored or sent. */
  | { status: "capped"; cap: ConfirmCap }
  | { status: "failed"; reason: NonNullable<SendResult["reason"]> };

interface Target {
  kind: WatchKind;
  repoFullName: string | null;
  target: string;
}

export function watchTargets(fields: Pick<SubscribeFields, "repo" | "weekly">): Target[] {
  const out: Target[] = [];
  if (fields.repo) out.push({ kind: "repo", repoFullName: fields.repo, target: `repo:${fields.repo.toLowerCase()}` });
  if (!fields.repo || fields.weekly) out.push({ kind: "general", repoFullName: null, target: "general" });
  return out;
}

/**
 * Which site-wide cap on confirm emails is reached, if any. Counts confirm emails that went out
 * or are going out (not failed ones). Reads no address, so it takes the same time for everyone.
 */
export async function confirmCapReached(opts: { now?: Date } = {}): Promise<ConfirmCap | null> {
  const now = opts.now ?? new Date();
  const hourAgo = new Date(now.getTime() - HOUR).toISOString();
  const dayAgo = new Date(now.getTime() - DAY);
  const [row] = await getDb()
    .select({
      hour: sql<number>`(count(*) filter (where ${emailLog.createdAt} >= ${hourAgo}::timestamptz))::int`,
      day: sql<number>`count(*)::int`,
    })
    .from(emailLog)
    .where(and(eq(emailLog.kind, "confirm"), ne(emailLog.status, "failed"), gte(emailLog.createdAt, dayAgo)));
  if ((row?.day ?? 0) >= CONFIRM_CAP_PER_DAY) return "day";
  if ((row?.hour ?? 0) >= CONFIRM_CAP_PER_HOUR) return "hour";
  return null;
}

/**
 * Tells the owner a cap was reached: counts it in metrics every time, and once per cap window logs
 * it and emails SUPPORT_EMAIL (when set). Never throws.
 */
export async function noteConfirmCap(cap: ConfirmCap): Promise<void> {
  try {
    await count("alert_confirm_capped");
    const gate = await rateLimit({
      bucket: `alerts-confirm-cap-${cap}`,
      ip: "all",
      limit: 1,
      windowSeconds: cap === "hour" ? 3600 : 86400,
      onError: "deny",
    });
    if (!gate.ok) return;
    const limit = cap === "hour" ? CONFIRM_CAP_PER_HOUR : CONFIRM_CAP_PER_DAY;
    console.error(`[breakdate] alerts: confirm email cap reached (${limit} per ${cap}). New sign-ups are refused until it drops.`);
    let to: string | undefined;
    try {
      to = env().SUPPORT_EMAIL;
    } catch {
      to = undefined;
    }
    if (!to) return;
    const result = await sendEmail({ to, ...capNoticeEmail({ window: cap, limit }), tags: [{ name: "kind", value: "cap-notice" }] });
    if (!result.sent) console.warn(`[breakdate] alerts: cap note not sent (${result.reason ?? "error"})`);
  } catch {
    console.warn("[breakdate] alerts: cap note failed");
  }
}

export async function subscribe(fields: SubscribeFields, opts: { now?: Date } = {}): Promise<SubscribeOutcome> {
  const db = getDb();
  const now = opts.now ?? new Date();

  const [sub] = await db
    .insert(alertSubscribers)
    .values({ email: fields.email })
    .onConflictDoUpdate({ target: alertSubscribers.email, set: { updatedAt: now } })
    .returning();
  if (!sub) throw new Error("subscribe: no subscriber row");

  const targets = watchTargets(fields);
  const existing = await db
    .select()
    .from(alertWatches)
    .where(and(eq(alertWatches.subscriberId, sub.id), inArray(alertWatches.target, targets.map((t) => t.target))));
  const byTarget = new Map(existing.map((w) => [w.target, w]));

  const needed = targets.filter((t) => {
    const w = byTarget.get(t.target);
    return !(w && w.status === "active" && !sub.unsubscribedAt);
  });
  if (needed.length === 0) return { status: "already" };

  const recentlySent = needed.every((t) => {
    const w = byTarget.get(t.target);
    return (
      w?.status === "pending" &&
      w.confirmSentAt !== null &&
      now.getTime() - w.confirmSentAt.getTime() < CONFIRM_RESEND_MINUTES * MINUTE &&
      w.confirmExpiresAt !== null &&
      w.confirmExpiresAt.getTime() > now.getTime()
    );
  });
  if (recentlySent) return { status: "throttled" };

  const [sentToday] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(emailLog)
    .where(
      and(
        eq(emailLog.subscriberId, sub.id),
        eq(emailLog.kind, "confirm"),
        ne(emailLog.status, "failed"),
        gte(emailLog.createdAt, new Date(now.getTime() - DAY)),
      ),
    );
  if ((sentToday?.n ?? 0) >= MAX_CONFIRMS_PER_DAY) return { status: "throttled" };

  const cap = await confirmCapReached({ now });
  if (cap) return { status: "capped", cap };

  const { token, hash } = newToken();
  const expires = new Date(now.getTime() + CONFIRM_VALID_DAYS * DAY);
  for (const t of needed) {
    await db
      .insert(alertWatches)
      .values({
        subscriberId: sub.id,
        kind: t.kind,
        repoFullName: t.repoFullName,
        target: t.target,
        status: "pending",
        confirmTokenHash: hash,
        confirmExpiresAt: expires,
        confirmSentAt: now,
      })
      .onConflictDoUpdate({
        target: [alertWatches.subscriberId, alertWatches.target],
        set: {
          status: "pending",
          repoFullName: t.repoFullName,
          confirmTokenHash: hash,
          confirmExpiresAt: expires,
          confirmSentAt: now,
          updatedAt: now,
        },
      });
  }

  const [log] = await db
    .insert(emailLog)
    .values({ subscriberId: sub.id, kind: "confirm", dedupeKey: `c:${hash.slice(0, 22)}`, status: "sending", createdAt: now })
    .returning({ id: emailLog.id });

  const message = confirmEmail({
    confirmUrl: confirmUrl(token),
    repos: needed.flatMap((t) => (t.repoFullName ? [t.repoFullName] : [])),
    general: needed.some((t) => t.kind === "general"),
    validDays: CONFIRM_VALID_DAYS,
  });
  const result = await sendEmail({
    to: sub.email,
    ...message,
    idempotencyKey: log ? `confirm-${log.id}` : undefined,
    tags: [{ name: "kind", value: "confirm" }],
  });

  if (result.sent) {
    if (log) {
      await db
        .update(emailLog)
        .set({ status: "sent", sentAt: new Date(), providerId: result.id ?? null })
        .where(eq(emailLog.id, log.id));
    }
    await count("alert_subscribed");
    return { status: "sent" };
  }

  const reason = result.reason ?? "error";
  if (log) await db.update(emailLog).set({ status: "failed", error: reason }).where(eq(emailLog.id, log.id));
  // The email never left, so let the person try again at once.
  await db
    .update(alertWatches)
    .set({ confirmSentAt: null, updatedAt: now })
    .where(and(eq(alertWatches.subscriberId, sub.id), eq(alertWatches.confirmTokenHash, hash)));
  return { status: "failed", reason };
}
