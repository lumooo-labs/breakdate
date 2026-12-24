// GET /api/cron/alerts: the daily alerts job. Owner: web-alerts.
// Called once a day from 07:00 UTC with "Authorization: Bearer <CRON_SECRET>", by the server itself
// (lib/cron/scheduler.ts) or by Vercel Cron (vercel.json).
// Countdown emails 30, 7 and 1 day before each watched repo's earliest break date, new-findings
// emails after weekly rescans, and the Switch List digest on Mondays. See lib/alerts/cron.ts.
import { runAlertsCron } from "@/lib/alerts/cron";
import { errorCode, json } from "@/lib/alerts/http";
import { isCronRequest, jsonError } from "@/lib/auth/request";
import { pruneRateLimits } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
// Rescans download repos and emails are paced, so allow up to 5 minutes. The job stops starting
// new work after 4 minutes and the next run picks up the rest.
export const maxDuration = 300;

export async function GET(req: Request): Promise<Response> {
  if (!isCronRequest(req)) return jsonError(401, "unauthorized");
  // Belt and braces: old rate-limit rows go even on days with no traffic (the privacy page says about two days).
  await pruneRateLimits().catch(() => {});
  try {
    return json(await runAlertsCron());
  } catch (err) {
    console.error("[breakdate] alerts: cron failed:", errorCode(err));
    return jsonError(500, "cron-failed");
  }
}
