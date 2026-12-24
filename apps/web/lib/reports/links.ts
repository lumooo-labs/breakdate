// Private, revocable links to client reports. Owner: web-billing-reports.
import "server-only";
import { and, count, desc, eq, isNull } from "drizzle-orm";
import { canUseClientReports } from "@/lib/billing/limits";
import { getDb } from "@/lib/db";
import { clients, reportLinks, type ReportLink } from "@/lib/db/schema";
import { absoluteUrl } from "@/lib/site";
import { hashReportToken, isReportTokenFormat, newReportToken } from "./tokens";

/** Most links a user can have open at once. Revoke old ones to make more. */
export const MAX_ACTIVE_LINKS = 200;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function reportUrl(token: string): string {
  return absoluteUrl(`/r/${token}`);
}

export type CreateLinkResult = { ok: true; id: string; token: string; url: string } | { ok: false; reason: string };

/**
 * Make a new link for one client, or for all projects when clientId is null. Returns the token
 * once; only its hash is stored.
 */
export async function createReportLink(userId: string, clientId: string | null): Promise<CreateLinkResult> {
  if (!(await canUseClientReports(userId))) {
    return { ok: false, reason: "Client reports are on the Care and Agency plans." };
  }
  const db = getDb();
  if (clientId !== null) {
    if (!UUID.test(clientId)) return { ok: false, reason: "Pick a client from the list." };
    const [client] = await db
      .select({ id: clients.id })
      .from(clients)
      .where(and(eq(clients.id, clientId), eq(clients.userId, userId)))
      .limit(1);
    if (!client) return { ok: false, reason: "Pick a client from the list." };
  }
  const [open] = await db
    .select({ n: count() })
    .from(reportLinks)
    .where(and(eq(reportLinks.userId, userId), isNull(reportLinks.revokedAt)));
  if ((open?.n ?? 0) >= MAX_ACTIVE_LINKS) {
    return { ok: false, reason: `You have ${MAX_ACTIVE_LINKS} open links. Turn off some old ones first.` };
  }
  const { token, hash } = newReportToken();
  const [row] = await db.insert(reportLinks).values({ userId, clientId, tokenHash: hash }).returning({ id: reportLinks.id });
  return { ok: true, id: row!.id, token, url: reportUrl(token) };
}

export interface ReportLinkSummary {
  id: string;
  clientId: string | null;
  clientName: string | null;
  createdAt: Date;
  revokedAt: Date | null;
}

export async function listReportLinks(userId: string): Promise<ReportLinkSummary[]> {
  return getDb()
    .select({
      id: reportLinks.id,
      clientId: reportLinks.clientId,
      clientName: clients.name,
      createdAt: reportLinks.createdAt,
      revokedAt: reportLinks.revokedAt,
    })
    .from(reportLinks)
    .leftJoin(clients, eq(clients.id, reportLinks.clientId))
    .where(eq(reportLinks.userId, userId))
    .orderBy(desc(reportLinks.createdAt))
    .limit(500);
}

/** Turn a link off for good. Returns false if it is not this user's or was already off. */
export async function revokeReportLink(userId: string, linkId: string): Promise<boolean> {
  if (!UUID.test(linkId)) return false;
  const rows = await getDb()
    .update(reportLinks)
    .set({ revokedAt: new Date() })
    .where(and(eq(reportLinks.id, linkId), eq(reportLinks.userId, userId), isNull(reportLinks.revokedAt)))
    .returning({ id: reportLinks.id });
  return rows.length > 0;
}

export interface ResolvedReportLink {
  link: ReportLink;
  clientName: string | null;
}

/** The open link for a token, or null for a bad, unknown or revoked token. */
export async function resolveReportToken(token: unknown): Promise<ResolvedReportLink | null> {
  if (!isReportTokenFormat(token)) return null;
  const [row] = await getDb()
    .select({ link: reportLinks, clientName: clients.name })
    .from(reportLinks)
    .leftJoin(clients, eq(clients.id, reportLinks.clientId))
    .where(and(eq(reportLinks.tokenHash, hashReportToken(token)), isNull(reportLinks.revokedAt)))
    .limit(1);
  return row ?? null;
}
