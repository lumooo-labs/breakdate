// POST /api/projects/[id]/client  Set or clear a project's client (body: client=<name>, empty clears).
// Owner: web-dashboard.
import type { NextRequest } from "next/server";
import { guardProjectPost } from "@/lib/dashboard/guard";
import { done, fail, readFields } from "@/lib/dashboard/http";
import { setProjectClient } from "@/lib/dashboard/projects";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const g = await guardProjectPost(req, ctx.params);
  if (!g.ok) return g.response;
  const page = `/app/projects/${g.project.id}`;
  const fields = await readFields(req);
  if (!fields) return fail(req, page, 400, "bad-request");
  const result = await setProjectClient(g.user.id, g.project.id, fields.client ?? "");
  if (result === "client-name") return fail(req, page, 400, "client-name");
  if (result === "not-found") return fail(req, "/app", 404, "not-found");
  return done(req, page, "client-saved");
}
