// Shared checks for POST routes under /api/projects/[id]. Owner: web-dashboard.
// Order: signed in, same origin (CSRF), a well-formed id, and the project belongs to this user.
// A project of another user answers exactly like a missing one (404), so ids cannot be probed.
import "server-only";
import type { NextRequest } from "next/server";
import { isSameOriginRequest } from "@/lib/auth/request";
import type { Project, User } from "@/lib/db/schema";
import { fail, isUuid, requestUser, signInFirst } from "./http";
import { getProjectForUser } from "./projects";

export type Guarded = { ok: true; user: User; project: Project } | { ok: false; response: Response };

export async function guardProjectPost(req: NextRequest, params: Promise<{ id: string }>): Promise<Guarded> {
  const { id } = await params;
  const page = isUuid(id) ? `/app/projects/${id}` : "/app";
  const user = await requestUser(req);
  if (!user) return { ok: false, response: signInFirst(req, page) };
  if (!isSameOriginRequest(req)) return { ok: false, response: fail(req, page, 403, "forbidden") };
  if (!isUuid(id)) return { ok: false, response: fail(req, "/app", 404, "not-found") };
  const project = await getProjectForUser(user.id, id);
  if (!project) return { ok: false, response: fail(req, "/app", 404, "not-found") };
  return { ok: true, user, project };
}
