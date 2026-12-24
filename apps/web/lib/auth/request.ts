// Request checks shared by route handlers. Owner: web-scaffold.
import { env } from "@/lib/env";
import { siteUrl } from "@/lib/site";
import { safeEqual } from "./crypto";

/**
 * True when a state-changing request (POST, PUT, PATCH, DELETE) comes from this site.
 * Uses Sec-Fetch-Site when the browser sends it, else the Origin header. Requests with
 * neither are refused. Session cookies are SameSite=Lax as a second layer.
 */
export function isSameOriginRequest(req: Request): boolean {
  const site = req.headers.get("sec-fetch-site");
  if (site) return site === "same-origin";
  const origin = req.headers.get("origin");
  if (!origin || origin === "null") return false;
  const allowed = new Set<string>();
  try {
    allowed.add(new URL(req.url).origin);
  } catch {
    // ignore
  }
  allowed.add(new URL(siteUrl()).origin);
  return allowed.has(origin);
}

/** True when the request carries "Authorization: Bearer <CRON_SECRET>" (the scheduler or Vercel Cron sends this). */
export function isCronRequest(req: Request): boolean {
  let secret: string | undefined;
  try {
    secret = env().CRON_SECRET;
  } catch {
    return false;
  }
  if (!secret) return false;
  const header = req.headers.get("authorization") ?? "";
  return safeEqual(header, `Bearer ${secret}`);
}

/** Standard JSON error responses. Keep messages short and safe to show. */
export function jsonError(status: number, error: string, message?: string): Response {
  return Response.json({ error, ...(message ? { message } : {}) }, { status, headers: { "Cache-Control": "no-store" } });
}

export type LimitedBody = { ok: true; bytes: Uint8Array<ArrayBuffer> } | { ok: false; error: "too-large" | "unreadable" };

/**
 * Read a request body, but never more than `maxBytes`. Streams and counts bytes, and stops and
 * cancels the upload as soon as the limit is passed, so a chunked request with no Content-Length
 * cannot make the server buffer it all (req.text(), req.arrayBuffer() and req.formData() do).
 * A Content-Length over the limit is refused before reading anything.
 *
 *   const body = await readBodyLimited(req, 1_000_000);
 *   if (!body.ok) return jsonError(body.error === "too-large" ? 413 : 400, body.error);
 *   const raw = bodyText(body.bytes);                       // text or JSON
 *   const form = await new Response(body.bytes, { headers: { "content-type": req.headers.get("content-type") ?? "" } }).formData();
 */
export async function readBodyLimited(req: Request, maxBytes: number): Promise<LimitedBody> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw new Error("readBodyLimited: maxBytes must be a whole number.");
  const declared = req.headers.get("content-length");
  if (declared !== null && /^\d+$/.test(declared.trim()) && Number(declared) > maxBytes) {
    await req.body?.cancel().catch(() => {});
    return { ok: false, error: "too-large" };
  }
  if (!req.body) return { ok: true, bytes: new Uint8Array(0) };
  let reader: ReadableStreamDefaultReader<Uint8Array>;
  try {
    reader = req.body.getReader();
  } catch {
    return { ok: false, error: "unreadable" };
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => {});
        return { ok: false, error: "too-large" };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, error: "unreadable" };
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.byteLength;
  }
  return { ok: true, bytes };
}

/** UTF-8 text of a body read with readBodyLimited. */
export function bodyText(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}
