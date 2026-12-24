// Small pure helpers for dashboard URLs. Owner: web-dashboard. Safe in any module (no server-only).
import { parseRepoInput } from "@/lib/checker/repo-name";

export const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * Where /app sends a visit that carries work for another page, or null to show the overview.
 * - GitHub's Setup URL may point here: ?installation_id=..&setup_action=install|update|request.
 *   The sync route reads the installations again with the user's own token (the id in the URL is
 *   never trusted), so it runs on that visit.
 * - The public checker's "Open a fix pull request" button signs people in to /app?add=owner/name.
 *   Only a valid GitHub owner/name is passed on; anything else is dropped.
 */
export function overviewRedirect(params: Record<string, string | string[] | undefined>): string | null {
  const action = one(params.setup_action);
  if (action && /^(install|update|request)$/.test(action)) return `/api/github/setup?setup_action=${action}`;
  const add = parseRepoInput(one(params.add));
  if (add) return `/app/projects/new?add=${encodeURIComponent(add.fullName)}`;
  return null;
}

/** A valid "owner/name" from ?add=, or null. */
export function addParam(params: Record<string, string | string[] | undefined>): string | null {
  return parseRepoInput(one(params.add))?.fullName ?? null;
}
