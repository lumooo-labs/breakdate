// /api/projects  List (GET) and add (POST) dashboard projects. Owner: web-dashboard.
// POST takes a form or JSON: repo="<installationId>:<repoId>" (or installationId and repoId) and an
// optional client name. Plan limits are enforced on the server (lib/billing/limits.ts). The repo's
// name and visibility come from GitHub, never from the form. After adding, the first scan runs.
import type { NextRequest } from "next/server";
import { isSameOriginRequest } from "@/lib/auth/request";
import { getUserToken } from "@/lib/auth/user";
import { done, fail, positiveInt, readFields, requestUser, signInFirst, wantsJson } from "@/lib/dashboard/http";
import { listProjectRows } from "@/lib/dashboard/overview";
import { addProject } from "@/lib/dashboard/projects";
import { scanProject } from "@/lib/dashboard/scan";

export const dynamic = "force-dynamic";
// The first scan downloads the repo; allow time for a large one.
export const maxDuration = 120;

const NEW_PAGE = "/app/projects/new";

export async function GET(req: NextRequest): Promise<Response> {
  const user = await requestUser(req);
  if (!user) return Response.json({ ok: false, error: "unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  const rows = await listProjectRows(user.id);
  return Response.json(
    {
      ok: true,
      projects: rows.map((r) => ({
        id: r.project.id,
        repo: r.project.repoFullName,
        private: r.project.private,
        client: r.clientName,
        state: r.state,
        earliestDate: r.lastDone?.earliestDate ?? null,
        breaking: r.lastDone?.breakingCount ?? 0,
        fixable: r.lastDone?.fixableCount ?? 0,
        lastScanAt: r.project.lastScanAt?.toISOString() ?? null,
        openFixPrs: r.openFixPrs,
      })),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(req: NextRequest): Promise<Response> {
  const user = await requestUser(req);
  if (!user) return signInFirst(req, NEW_PAGE);
  if (!isSameOriginRequest(req)) return fail(req, NEW_PAGE, 403, "forbidden");

  const fields = await readFields(req);
  if (!fields) return fail(req, NEW_PAGE, 400, "bad-request");
  let installationId = positiveInt(fields.installationId);
  let repoId = positiveInt(fields.repoId);
  if (fields.repo) {
    const [a, b] = fields.repo.split(":");
    installationId = positiveInt(a);
    repoId = positiveInt(b);
  }
  if (!installationId || !repoId) return fail(req, NEW_PAGE, 400, "bad-request");

  const result = await addProject(
    user.id,
    { installationId, repoId, clientName: fields.client },
    { userToken: await getUserToken(user.id) },
  );
  if (!result.ok) {
    if (result.error === "already-added" && result.projectId && !wantsJson(req)) {
      return fail(req, `/app/projects/${result.projectId}`, result.status, result.error);
    }
    return fail(req, NEW_PAGE, result.status, result.error, result.reason ? { reason: result.reason } : {});
  }

  // First scan now, so the project page has results. A failed scan is stored with its reason.
  const scan = await scanProject(result.project.id).catch(() => null);
  return done(req, `/app/projects/${result.project.id}`, "added", {
    project: { id: result.project.id, repo: result.project.repoFullName },
    scan: scan ? { id: scan.id, status: scan.status } : null,
  });
}
