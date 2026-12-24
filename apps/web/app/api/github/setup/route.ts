// GET /api/github/setup  The GitHub App "Setup URL" (after install or update), and the dashboard's
// "Refresh installations" link. Owner: web-dashboard.
//
// The installation_id in the query string is not trusted: the user's installations are read again
// from GET /user/installations with their own token and copied into user_installations.
// Syncing is idempotent and only reads from GitHub, so a GET is safe here.
import type { NextRequest } from "next/server";
import { getUserToken } from "@/lib/auth/user";
import { requestUser, seeOther, signInFirst, withParam } from "@/lib/dashboard/http";
import { syncUserInstallations } from "@/lib/dashboard/installations";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest): Promise<Response> {
  const params = req.nextUrl.searchParams;
  const action = params.get("setup_action");
  const user = await requestUser(req);
  if (!user) {
    // Keep only the parameters this route reads, so the return path stays short and clean.
    const back = new URLSearchParams();
    if (action && /^[a-z_]{1,32}$/.test(action)) back.set("setup_action", action);
    return signInFirst(req, `/api/github/setup${back.size ? `?${back}` : ""}`);
  }
  if (action === "request") return seeOther(req, withParam("/app", "notice", "install-requested"));

  const token = await getUserToken(user.id);
  if (!token) return signInFirst(req, "/api/github/setup");
  let count = 0;
  try {
    count = (await syncUserInstallations(user.id, token)).length;
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (status === 401) return signInFirst(req, "/api/github/setup");
    console.warn("[breakdate] installation sync failed:", err instanceof Error ? err.message : "unknown error");
    return seeOther(req, withParam("/app", "error", "sync-failed"));
  }
  if (count === 0) return seeOther(req, withParam("/app", "notice", "synced"));
  return seeOther(req, withParam("/app/projects/new", "notice", action === "install" || action === "update" ? "installed" : "synced"));
}
