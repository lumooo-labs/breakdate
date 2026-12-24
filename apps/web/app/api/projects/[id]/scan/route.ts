// POST /api/projects/[id]/scan  "Scan now" for a project the user owns. Owner: web-dashboard.
import { desc, eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { getDb } from "@/lib/db";
import { scans } from "@/lib/db/schema";
import { guardProjectPost } from "@/lib/dashboard/guard";
import { done, fail } from "@/lib/dashboard/http";
import { scanProject } from "@/lib/dashboard/scan";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** A new scan may start this long after the last one. */
const MIN_SCAN_GAP_MS = 60_000;

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const g = await guardProjectPost(req, ctx.params);
  if (!g.ok) return g.response;
  const page = `/app/projects/${g.project.id}`;

  const [last] = await getDb()
    .select({ createdAt: scans.createdAt, status: scans.status })
    .from(scans)
    .where(eq(scans.projectId, g.project.id))
    .orderBy(desc(scans.createdAt))
    .limit(1);
  if (last && last.status !== "running" && Date.now() - last.createdAt.getTime() < MIN_SCAN_GAP_MS) {
    return fail(req, page, 429, "scan-too-soon");
  }

  const scan = await scanProject(g.project.id);
  if (scan.status === "running") return fail(req, page, 409, "scan-busy");
  if (scan.status !== "done") return fail(req, page, 502, "scan-failed", { scanId: scan.id });
  return done(req, page, "scanned", { scan: { id: scan.id, status: scan.status, breaking: scan.breakingCount, fixable: scan.fixableCount } });
}
