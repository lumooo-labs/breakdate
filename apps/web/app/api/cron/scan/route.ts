// GET /api/cron/scan  Rescans of every dashboard project, in batches, then the day's project email
// alerts. Owner: web-dashboard.
// Called every hour with "Authorization: Bearer <CRON_SECRET>", by the server itself
// (lib/cron/scheduler.ts) or by Vercel Cron (vercel.json).
// Each run scans up to 25 projects not scanned in the last 6 days, in a fair order (paying accounts
// first, then round robin, at most 5 per account), and reports how many are still due. Then it
// sends the 30, 7 and 1 day countdown and new-lines emails for projects not yet looked at today.
import { isCronRequest, jsonError } from "@/lib/auth/request";
import { scanDueProjects } from "@/lib/dashboard/cron";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: Request): Promise<Response> {
  if (!isCronRequest(req)) return jsonError(401, "unauthorized");
  // 200 s of scans leaves room for the alerts pass (up to 50 s) inside the 300 s limit.
  const result = await scanDueProjects({ batchSize: 25, budgetMs: 200_000 });
  return Response.json({ ok: true, ...result }, { headers: { "Cache-Control": "no-store" } });
}
