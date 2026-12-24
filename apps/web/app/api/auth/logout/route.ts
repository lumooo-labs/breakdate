// POST /api/auth/logout  Sign out. Owner: web-scaffold. GET is not allowed (Next answers 405).
// Sign out ends the session on every device: it raises users.session_version, so any copy of the
// session cookie stops working, not only the one in this browser.
import { NextResponse, type NextRequest } from "next/server";
import { isSameOriginRequest, jsonError } from "@/lib/auth/request";
import { sessionCookieName, sessionCookieOptions } from "@/lib/auth/session";
import { resolveSessionToken, revokeSessions } from "@/lib/auth/user";

export async function POST(req: NextRequest): Promise<Response> {
  if (!isSameOriginRequest(req)) return jsonError(403, "forbidden", "Sign out must come from this site.");
  try {
    const current = await resolveSessionToken(req.cookies.get(sessionCookieName())?.value);
    if (current) await revokeSessions(current.user.id);
  } catch (err) {
    // Still clear the cookie in this browser. The cookie expires on its own within 30 days.
    console.warn("[breakdate] sign out could not end other sessions:", err instanceof Error ? err.name : "unknown error");
  }
  const res = new NextResponse(null, { status: 303, headers: { Location: "/" } });
  res.cookies.set(sessionCookieName(), "", sessionCookieOptions(0));
  res.headers.set("Cache-Control", "no-store");
  return res;
}
