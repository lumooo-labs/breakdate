// POST /api/projects/[id]/alerts  Turn a project's email alerts on or off (body: email=on|off).
// Same-origin only, for a project the user owns. Owner: web-dashboard.
import type { NextRequest } from "next/server";
import { setProjectEmail } from "@/lib/dashboard/alerts";
import { guardProjectPost } from "@/lib/dashboard/guard";
import { done, fail, readFields } from "@/lib/dashboard/http";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const g = await guardProjectPost(req, ctx.params);
  if (!g.ok) return g.response;
  const page = `/app/projects/${g.project.id}`;
  const fields = await readFields(req);
  const value = fields?.email;
  if (value !== "on" && value !== "off") return fail(req, page, 400, "bad-request");
  await setProjectEmail(g.project.id, value === "on");
  return done(req, `${page}#alerts`, value === "on" ? "alerts-on" : "alerts-off", { email: value });
}
