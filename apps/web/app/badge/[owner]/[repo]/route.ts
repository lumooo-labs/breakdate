// GET /badge/owner/name (or /badge/owner/name.svg): the README badge. Owner: web-checker.
//
// Answers from the newest stored public check, so it is fast and costs no GitHub call. A repo that
// nobody has checked on the site says "not checked": a badge request never starts a first check
// (made-up names in badge URLs would otherwise spend the shared GitHub budget). Stale results (older
// than a day, or from an older dataset) refresh in the background, at most once an hour per repo and
// within the badge caps in lib/checker/config.ts. Never says "safe" without a finished scan.
import { todayUtc } from "@/components/ui/Countdown";
import { checkPublicRepo, getLatestPublicScan } from "@/lib/checker";
import { runAfterResponse } from "@/lib/checker/background";
import { BADGE_COLORS, BADGE_LABEL, badgeCacheControl, badgeContent, badgeState, renderBadgeSvg, type BadgeState } from "@/lib/checker/badge";
import { CHECK_LIMITS } from "@/lib/checker/config";
import { parseRepoParams } from "@/lib/checker/repo-name";
import { claimBadgeRefresh } from "@/lib/checker/store";
import { count } from "@/lib/metrics";

export const dynamic = "force-dynamic";
// The background refresh started by a badge request may run this long.
export const maxDuration = 60;

type Params = Promise<{ owner: string; repo: string }>;

function svg(body: string, state: BadgeState | "invalid", status = 200): Response {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Cache-Control": badgeCacheControl(state),
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function GET(_req: Request, { params }: { params: Params }): Promise<Response> {
  const { owner, repo } = await params;
  const name = repo.toLowerCase().endsWith(".svg") ? repo.slice(0, -4) : repo;
  const ref = parseRepoParams(owner, name);
  await count("badge_served");
  if (!ref) {
    return svg(renderBadgeSvg({ label: BADGE_LABEL, message: "invalid repo", color: BADGE_COLORS.unknown }), "invalid", 404);
  }

  const now = new Date();
  const today = todayUtc(now);
  const scan = await getLatestPublicScan(ref.fullName).catch(() => null);
  const state = badgeState(scan, today, now);

  if (scan && state.refresh) {
    const claimed = await claimBadgeRefresh(ref.key, now, CHECK_LIMITS.badgeRefreshEverySeconds).catch(() => false);
    if (claimed) runAfterResponse(checkPublicRepo(ref.fullName, { origin: "badge" }));
  }

  return svg(renderBadgeSvg(badgeContent(state)), state);
}
