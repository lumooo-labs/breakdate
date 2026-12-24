// Helpers for dashboard route handlers. Owner: web-dashboard.
//
// - requestUser(req): the signed-in user from the request's session cookie. Route handlers read the
//   cookie from the Request (not next/headers), so they work the same in tests.
// - Forms post to route handlers and get a 303 back to a page with ?error=<code> or ?notice=<code>.
//   Pages show fixed messages for known codes only (lib/dashboard/messages.ts), so nothing from the
//   URL is ever echoed. Clients that ask for JSON get JSON instead.
import "server-only";
import type { NextRequest } from "next/server";
import { bodyText, readBodyLimited } from "@/lib/auth/request";
import { sessionCookieName } from "@/lib/auth/session";
import { getSessionUser, signInPath } from "@/lib/auth/user";
import type { User } from "@/lib/db/schema";
import { localPath } from "@/lib/site";
import type { DashboardError, DashboardNotice } from "./messages";

/**
 * The signed-in user for this request, or null. Uses lib/auth's full check, so a cookie from a
 * session that was signed out (session version raised) is refused, not just a bad signature.
 */
export async function requestUser(req: NextRequest): Promise<User | null> {
  return getSessionUser(req.cookies.get(sessionCookieName())?.value);
}

/** True when the client asked for JSON rather than a page. */
export function wantsJson(req: Request): boolean {
  const accept = req.headers.get("accept") ?? "";
  const type = req.headers.get("content-type") ?? "";
  return type.includes("application/json") || (accept.includes("application/json") && !accept.includes("text/html"));
}

const NO_STORE = { "Cache-Control": "no-store" };

/** 303 to a path on this site. */
export function seeOther(_req: Request, path: string): Response {
  return new Response(null, { status: 303, headers: { Location: localPath(path), ...NO_STORE } });
}

/** Path with ?error= or ?notice= added. A #fragment in `path` is kept. */
export function withParam(path: string, key: "error" | "notice", value: string, extra: Record<string, string> = {}): string {
  const url = new URL(path, "https://x.invalid");
  url.searchParams.set(key, value);
  for (const [k, v] of Object.entries(extra)) url.searchParams.set(k, v);
  return url.pathname + url.search + url.hash;
}

/** Error answer: JSON for API clients, else a 303 back to `page` with ?error=code. */
export function fail(req: Request, page: string, status: number, error: DashboardError, extra: Record<string, string | number> = {}): Response {
  if (wantsJson(req)) return Response.json({ ok: false, error, ...extra }, { status, headers: NO_STORE });
  const strings = Object.fromEntries(Object.entries(extra).filter(([k]) => k === "pr").map(([k, v]) => [k, String(v)]));
  return seeOther(req, withParam(page, "error", error, strings));
}

/** Success answer: JSON for API clients, else a 303 to `page` with ?notice=code. */
export function done(req: Request, page: string, notice: DashboardNotice, data: Record<string, unknown> = {}, extra: Record<string, string> = {}): Response {
  if (wantsJson(req)) return Response.json({ ok: true, ...data }, { headers: NO_STORE });
  return seeOther(req, withParam(page, "notice", notice, extra));
}

/** Not signed in: 401 JSON, or the sign-in page that comes back to `returnTo`. */
export function signInFirst(req: Request, returnTo: string): Response {
  if (wantsJson(req)) return Response.json({ ok: false, error: "unauthorized" }, { status: 401, headers: NO_STORE });
  return seeOther(req, signInPath(returnTo));
}

/** Read a form or JSON body as a flat string map. Bodies over 16 KB are refused. */
export async function readFields(req: Request): Promise<Record<string, string> | null> {
  // Streams with a hard cap, so a chunked upload with no Content-Length cannot be buffered whole.
  const body = await readBodyLimited(req, 16_384);
  if (!body.ok) return null;
  const type = req.headers.get("content-type") ?? "";
  try {
    if (type.includes("application/json")) {
      const data = JSON.parse(bodyText(body.bytes)) as unknown;
      if (!data || typeof data !== "object" || Array.isArray(data)) return null;
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(data)) if (typeof v === "string" || typeof v === "number") out[k] = String(v);
      return out;
    }
    const form = await new Response(body.bytes, { headers: { "content-type": type } }).formData();
    const out: Record<string, string> = {};
    for (const [k, v] of form.entries()) if (typeof v === "string") out[k] = v;
    return out;
  } catch {
    return {};
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True for a uuid. Checked before any query so a malformed id is a 404, not a database error. */
export function isUuid(value: string | undefined | null): value is string {
  return typeof value === "string" && UUID.test(value);
}

/** A positive safe integer from a string, or null. */
export function positiveInt(value: string | undefined | null): number | null {
  if (typeof value !== "string" || !/^\d{1,16}$/.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}
