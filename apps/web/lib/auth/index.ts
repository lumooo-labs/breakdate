// Public auth API. Owner: web-scaffold. Import from "@/lib/auth".
//
// Server components and pages:   const user = await requireUser({ returnTo: "/app" });
// Route handlers (JSON):         const user = await getCurrentUser(); if (!user) return jsonError(401, "unauthorized");
// Route handlers reading the cookie from the Request (works the same in tests):
//                                const user = await getSessionUser(req.cookies.get(sessionCookieName())?.value);
//                                Never call verifySessionToken() alone: it does not see sign-outs.
// Calling GitHub as the user:    const token = await getUserToken(user.id); // null: ask them to sign in again
// State-changing route handlers: if (!isSameOriginRequest(req)) return jsonError(403, "forbidden");
// Cron route handlers:           if (!isCronRequest(req)) return jsonError(401, "unauthorized");
// Bodies of unauthenticated posts: const body = await readBodyLimited(req, 64 * 1024); if (!body.ok) ...
export {
  getSession,
  getCurrentUser,
  getUserById,
  getSessionUser,
  resolveSessionToken,
  revokeSessions,
  requireUser,
  getUserToken,
  storeUserTokens,
  deleteUserTokens,
  upsertGitHubUser,
  signInPath,
  isAdmin,
} from "./user";
export { isSameOriginRequest, isCronRequest, jsonError, readBodyLimited, bodyText, type LimitedBody } from "./request";
export { sessionCookieName } from "./session";
export { safeReturnTo, DEFAULT_RETURN_TO } from "./return-to";
export type { Session } from "./session";
