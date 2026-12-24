// GET /api/projects/[id]/patch?base=<sha>[&swap=1]  The prepared fix as a .patch file, for people who
// would rather apply it themselves (git apply) than let the app open a pull request.
// Owner: web-dashboard. Read-only: nothing is written to GitHub. The owner's access and plan are
// checked again (lib/dashboard/repo.ts). When the default branch moved since the page was built,
// it answers 409 so the file always matches the diff the user looked at.
import type { NextRequest } from "next/server";
import { FixError, patchFileName, prepareFix } from "@/lib/dashboard/fix";
import { fail, isUuid, requestUser, signInFirst } from "@/lib/dashboard/http";
import { getProjectForUser } from "@/lib/dashboard/projects";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await ctx.params;
  const user = await requestUser(req);
  const fixPage = isUuid(id) ? `/app/projects/${id}/fix` : "/app";
  if (!user) return signInFirst(req, fixPage);
  if (!isUuid(id)) return fail(req, "/app", 404, "not-found");
  const project = await getProjectForUser(user.id, id);
  if (!project) return fail(req, "/app", 404, "not-found");
  const base = req.nextUrl.searchParams.get("base") ?? "";
  const swapModelOnly = req.nextUrl.searchParams.get("swap") === "1";
  const back = swapModelOnly ? `${fixPage}?swap=1` : fixPage;
  if (!/^[0-9a-f]{40}$/.test(base)) return fail(req, back, 400, "bad-request");

  try {
    const fix = await prepareFix(project, {}, { swapModelOnly });
    if (fix.baseSha !== base) return fail(req, back, 409, "branch-moved");
    if (!fix.diff) return fail(req, back, 422, "no-edits");
    const header = [
      `Breakdate fix for ${fix.repoFullName}, built from commit ${fix.baseSha.slice(0, 7)} on ${fix.defaultBranch} (${fix.today}).`,
      `${fix.changes.length} ${fix.changes.length === 1 ? "change" : "changes"} in ${fix.files.length} ${fix.files.length === 1 ? "file" : "files"}. Apply it in the repo with: git apply <this file>`,
      `${fix.manual.length} manual ${fix.manual.length === 1 ? "step is" : "steps are"} not in this file. They are listed on the prepare page and by npx breakdate fix.`,
      "",
      "",
    ].join("\n");
    return new Response(header + fix.diff, {
      headers: {
        "Content-Type": "text/x-patch; charset=utf-8",
        "Content-Disposition": `attachment; filename="${patchFileName(fix.repoFullName, fix.baseSha)}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    if (err instanceof FixError) return fail(req, back, err.code === "plan-private" || err.code === "plan-limit" ? 402 : 403, err.code);
    console.error("[breakdate] patch failed:", err instanceof Error ? err.name : "unknown error");
    return fail(req, back, 500, "github");
  }
}
