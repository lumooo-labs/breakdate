// POST /api/projects/[id]/remove  Stop watching a project. Owner: web-dashboard.
// Deletes the project, its scans and its fix pull request records in Breakdate. Nothing on GitHub changes.
import type { NextRequest } from "next/server";
import { guardProjectPost } from "@/lib/dashboard/guard";
import { done, fail, readFields } from "@/lib/dashboard/http";
import { removeProject } from "@/lib/dashboard/projects";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const g = await guardProjectPost(req, ctx.params);
  if (!g.ok) return g.response;
  const fields = await readFields(req);
  // The form asks the user to type the repo name, so a stray click cannot remove a project.
  if ((fields?.confirm ?? "").trim() !== g.project.repoFullName) return fail(req, `/app/projects/${g.project.id}`, 400, "bad-request");
  const removed = await removeProject(g.user.id, g.project.id);
  if (!removed) return fail(req, "/app", 404, "not-found");
  return done(req, "/app", "removed", { removed: g.project.id });
}
