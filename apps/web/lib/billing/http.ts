// Request and response helpers for the billing routes. Owner: web-billing-reports.
//
// The billing routes accept both an HTML form post (no JavaScript needed) and JSON:
// - form post: success is a 303 redirect to Stripe; an error is a 303 back to the page with
//   ?error=<code>, which the page turns into an inline message (never a toast).
// - JSON (Content-Type: application/json): success is {"url": "..."}; an error is
//   {"error": code, "message": text} with a 4xx/5xx status.
import "server-only";
import { BILLING_ERRORS, billingErrorMessage, type BillingErrorCode } from "./messages";
import { localPath } from "@/lib/site";

export type BodyKind = "form" | "json";

const MAX_BODY = 16 * 1024;

export interface ParsedBody {
  kind: BodyKind;
  /** String fields only. Anything else is dropped. */
  data: Record<string, string>;
}

/** Read a small form or JSON body. Never throws: a bad body gives empty data. */
export async function readBody(req: Request): Promise<ParsedBody> {
  const type = (req.headers.get("content-type") ?? "").toLowerCase();
  const kind: BodyKind = type.includes("application/json") ? "json" : "form";
  const data: Record<string, string> = {};
  const length = Number(req.headers.get("content-length") ?? "0");
  if (length > MAX_BODY) return { kind, data };
  try {
    if (kind === "json") {
      const text = await req.text();
      if (text.length > MAX_BODY) return { kind, data };
      const parsed: unknown = text ? JSON.parse(text) : {};
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed)) if (typeof v === "string") data[k] = v;
      }
    } else if (type.includes("application/x-www-form-urlencoded") || type.includes("multipart/form-data")) {
      const form = await req.formData();
      for (const [k, v] of form.entries()) if (typeof v === "string") data[k] = v.slice(0, 1000);
    }
  } catch {
    // Malformed body: treat as empty. The caller reports the missing fields.
  }
  return { kind, data };
}

const noStore = { "Cache-Control": "no-store" };

/** Send the browser to a Stripe page (form) or return the URL (JSON). */
export function goTo(kind: BodyKind, url: string): Response {
  if (kind === "json") return Response.json({ url }, { headers: noStore });
  return new Response(null, { status: 303, headers: { Location: url, ...noStore } });
}

export interface FailOptions {
  status: number;
  code: BillingErrorCode;
  /** Page to come back to for form posts, e.g. "/app/billing". */
  back: string;
  /** Which plan or action failed (refines the not-configured message; kept on the return URL). */
  action?: string;
}

/** Report an error: JSON body, or a redirect back to the page with ?error=<code>. */
export function fail(req: Request, kind: BodyKind, opts: FailOptions): Response {
  const message = billingErrorMessage(opts.code, opts.action) ?? BILLING_ERRORS[opts.code];
  if (kind === "json") {
    return Response.json({ error: opts.code, message }, { status: opts.status, headers: noStore });
  }
  const back = new URL(localPath(opts.back), "https://x.invalid");
  back.searchParams.set("error", opts.code);
  if (opts.action) back.searchParams.set("plan", opts.action);
  return new Response(null, { status: 303, headers: { Location: localPath(back.toString().slice(back.origin.length)), ...noStore } });
}
