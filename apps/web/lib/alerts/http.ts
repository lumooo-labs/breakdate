// Small request and response helpers for the alerts route handlers. Owner: web-alerts.

const MAX_BODY_BYTES = 8 * 1024;

/** True when the client asked for JSON (the WatchForm script does; a plain form post does not). */
export function wantsJson(req: Request): boolean {
  return (req.headers.get("accept") ?? "").toLowerCase().includes("application/json");
}

/** A 303 to a path on this site. Relative, so it works behind any proxy or host name. */
export function seeOther(path: string): Response {
  return new Response(null, { status: 303, headers: { Location: path, "Cache-Control": "no-store" } });
}

export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export class BodyError extends Error {
  constructor() {
    super("bad body");
    this.name = "BodyError";
  }
}

async function readText(req: Request, max: number): Promise<string> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > max) throw new BodyError();
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      throw new BodyError();
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  return new TextDecoder().decode(all);
}

/**
 * The fields of a small form or JSON body as a plain object. Accepts
 * application/x-www-form-urlencoded, multipart/form-data and application/json, up to 8 KB.
 * Throws BodyError for anything too large or unreadable.
 */
export async function readFields(req: Request, max = MAX_BODY_BYTES): Promise<Record<string, unknown>> {
  const type = (req.headers.get("content-type") ?? "").toLowerCase();
  if (type.includes("multipart/form-data")) {
    const declared = Number(req.headers.get("content-length") ?? "NaN");
    if (!Number.isFinite(declared) || declared > max) throw new BodyError();
    let form: FormData;
    try {
      form = await req.formData();
    } catch {
      throw new BodyError();
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of form.entries()) if (typeof v === "string" && !(k in out)) out[k] = v;
    return out;
  }
  const text = await readText(req, max);
  if (type.includes("application/json")) {
    try {
      const data: unknown = JSON.parse(text || "{}");
      if (!data || typeof data !== "object" || Array.isArray(data)) throw new BodyError();
      return data as Record<string, unknown>;
    } catch {
      throw new BodyError();
    }
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of new URLSearchParams(text)) if (!(k in out)) out[k] = v;
  return out;
}

/** A short, non-personal code for logs: a Postgres error code or the error's name. Never the message. */
export function errorCode(err: unknown): string {
  if (err && typeof err === "object") {
    const code = (err as { code?: unknown }).code;
    if (typeof code === "string" && /^[A-Z0-9_]{1,10}$/.test(code)) return code;
    const name = (err as { name?: unknown }).name;
    if (typeof name === "string" && name.length < 40) return name;
  }
  return "unknown";
}
