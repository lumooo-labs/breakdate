// Sending one alert email at most once. Owner: web-alerts.
//
// 1. Claim: insert an email_log row for (watch, dedupe key). The unique index means only one run
//    can claim it, even when two cron runs overlap.
// 2. Send with a fresh unsubscribe token (only its hash is stored, on the claim row).
// 3. Record the result. Delivery problems that may pass (outage, rate limit, no keys yet) release
//    the claim so the next run tries again. A refused message is kept as "failed" and not retried.
import "server-only";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { emailLog, type EmailKind } from "@/lib/db/schema";
import { sendEmail } from "@/lib/email/send";
import type { RenderedEmail } from "@/lib/email/templates/render";
import { newToken } from "./tokens";
import { listUnsubscribeHeaders, unsubscribePageUrl } from "./urls";

/** A claim still "sending" after this long belongs to a run that died. It is not sent again. */
const STALE_CLAIM_MS = 60 * 60_000;

export type DeliverResult =
  /** Sent now. */
  | "sent"
  /** An earlier run already handled this alert (sent, refused or died mid-send). */
  | "done-before"
  /** Another run is sending it right now. */
  | "busy"
  /** The provider refused this message. Not retried. */
  | "rejected"
  /** Not sent; try again next run. */
  | "retry"
  /** The provider asked us to slow down. Stop this run. */
  | "rate-limited";

export interface DeliverInput {
  subscriberId: string;
  watchId: string;
  to: string;
  kind: Exclude<EmailKind, "confirm">;
  dedupeKey: string;
  build: (links: { unsubscribeUrl: string }) => RenderedEmail;
  now?: Date;
}

export async function deliverAlert(input: DeliverInput): Promise<DeliverResult> {
  const db = getDb();
  const now = input.now ?? new Date();
  const { token, hash } = newToken();

  const [claim] = await db
    .insert(emailLog)
    .values({
      subscriberId: input.subscriberId,
      watchId: input.watchId,
      kind: input.kind,
      dedupeKey: input.dedupeKey,
      status: "sending",
      unsubscribeTokenHash: hash,
      createdAt: now,
    })
    .onConflictDoNothing()
    .returning({ id: emailLog.id });

  if (!claim) {
    const [existing] = await db
      .select({ status: emailLog.status, createdAt: emailLog.createdAt })
      .from(emailLog)
      .where(and(eq(emailLog.watchId, input.watchId), eq(emailLog.dedupeKey, input.dedupeKey)))
      .limit(1);
    if (!existing) return "retry";
    if (existing.status === "sending" && now.getTime() - existing.createdAt.getTime() < STALE_CLAIM_MS) return "busy";
    return "done-before";
  }

  const message = input.build({ unsubscribeUrl: unsubscribePageUrl(token) });
  const result = await sendEmail({
    to: input.to,
    ...message,
    headers: listUnsubscribeHeaders(token),
    idempotencyKey: `alert-${claim.id}`,
    tags: [{ name: "kind", value: input.kind }],
  });

  if (result.sent) {
    await db
      .update(emailLog)
      .set({ status: "sent", sentAt: new Date(), providerId: result.id ?? null })
      .where(eq(emailLog.id, claim.id));
    return "sent";
  }
  if (result.reason === "rejected") {
    await db.update(emailLog).set({ status: "failed", error: "rejected" }).where(eq(emailLog.id, claim.id));
    return "rejected";
  }
  await db.delete(emailLog).where(eq(emailLog.id, claim.id));
  return result.reason === "rate-limited" ? "rate-limited" : "retry";
}
