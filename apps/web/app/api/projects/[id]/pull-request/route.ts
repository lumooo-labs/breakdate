// POST /api/projects/[id]/pull-request  "Open pull request". Owner: web-dashboard.
// Same-origin only (CSRF), for a project the user owns. Body: base=<commit sha shown on the prepare
// page> and swap=1 when the prepare page had "also change model names in env and config files" on.
// The owner's access and plan are checked again first (lib/dashboard/repo.ts). Creates the branch
// breakdate/fix-YYYY-MM-DD from that commit through the Git Data API and opens a pull request as
// the Breakdate app. Never writes to the default branch. Refuses with
// "no-edits" when there is nothing to change.
import type { NextRequest } from "next/server";
import { FixError, openFixPullRequest } from "@/lib/dashboard/fix";
import { guardProjectPost } from "@/lib/dashboard/guard";
import { done, fail, readFields } from "@/lib/dashboard/http";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const STATUS: Record<string, number> = {
  "not-found": 404,
  "bad-request": 400,
  "no-edits": 422,
  "branch-moved": 409,
  "pr-limit": 429,
  "no-app-access": 403,
  "no-repo-access": 403,
  "unsupported-file": 422,
  "too-large": 413,
  "plan-private": 402,
  "plan-limit": 402,
  "access-lost": 403,
  "signin-again": 401,
  "repo-replaced": 409,
};

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const g = await guardProjectPost(req, ctx.params);
  if (!g.ok) return g.response;
  const fixPage = `/app/projects/${g.project.id}/fix`;
  const fields = await readFields(req);
  const base = fields?.base ?? "";
  // The same option the prepare page used, so the pull request matches the diff the user saw.
  const swapModelOnly = fields?.swap === "1";
  const back = swapModelOnly ? `${fixPage}?swap=1` : fixPage;
  if (!/^[0-9a-f]{40}$/.test(base)) return fail(req, back, 400, "bad-request");

  try {
    const pr = await openFixPullRequest(g.user.id, g.project.id, { baseSha: base, swapModelOnly });
    return done(req, `/app/projects/${g.project.id}`, "pr-opened", { pullRequest: { number: pr.number, url: pr.url, branch: pr.branch } }, { pr: String(pr.number) });
  } catch (err) {
    if (err instanceof FixError) {
      const page = err.code === "not-found" ? "/app" : back;
      return fail(req, page, STATUS[err.code] ?? 502, err.code);
    }
    console.error("[breakdate] open pull request failed:", err instanceof Error ? err.name : "unknown error");
    return fail(req, back, 500, "pr-failed");
  }
}
