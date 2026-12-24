// POST /api/projects/preview  "Check it first" for a private repo the user's plan does not cover:
// counts only (lib/dashboard/preview.ts). Body: preview="<installationId>:<repoId>". Same-origin
// only. Answers with a 303 to /app/projects/new?preview=<id>, where the counts are shown.
// Owner: web-dashboard.
import type { NextRequest } from "next/server";
import { isSameOriginRequest } from "@/lib/auth/request";
import { getUserToken } from "@/lib/auth/user";
import { done, fail, positiveInt, readFields, requestUser, signInFirst } from "@/lib/dashboard/http";
import { previewPrivateRepo } from "@/lib/dashboard/preview";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const NEW_PAGE = "/app/projects/new";

export async function POST(req: NextRequest): Promise<Response> {
  const user = await requestUser(req);
  if (!user) return signInFirst(req, NEW_PAGE);
  if (!isSameOriginRequest(req)) return fail(req, NEW_PAGE, 403, "forbidden");
  const fields = await readFields(req);
  const [a, b] = (fields?.preview ?? "").split(":");
  const installationId = positiveInt(a);
  const repoId = positiveInt(b);
  if (!installationId || !repoId) return fail(req, NEW_PAGE, 400, "bad-request");

  const result = await previewPrivateRepo(user.id, { installationId, repoId }, { token: await getUserToken(user.id) });
  if (!result.ok) return fail(req, NEW_PAGE, result.status, result.error);
  const p = result.preview;
  return done(
    req,
    NEW_PAGE,
    "previewed",
    { preview: { id: p.id, repo: p.repoFullName, status: p.status, breaking: p.breakingCount, edits: p.editCount, files: p.fileCount, manual: p.manualCount } },
    { preview: p.id },
  );
}
