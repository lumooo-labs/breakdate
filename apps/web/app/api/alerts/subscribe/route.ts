// POST /api/alerts/subscribe: sign up for email alerts. Owner: web-alerts.
//
// Fields: email, repo (optional, "owner/name" or a github.com link), weekly ("1" to also get the
// weekly Switch List; implied when repo is empty), website (honeypot, must be empty).
// Accepts a form post or JSON. With "Accept: application/json" it answers JSON; a plain form post
// (no JavaScript) is sent back to /alerts with ?sent=1 or ?error=<code>.
//
// The answer, and the time it takes, are the same whether or not the address is already signed
// up: everything before the answer reads no address data (form checks, per-IP limit, site-wide
// cap), and subscribe() with its lookups and the confirm email runs after the response is sent.
import { afterResponse } from "@/lib/alerts/background";
import { BodyError, errorCode, json, readFields, seeOther, wantsJson } from "@/lib/alerts/http";
import { SUBSCRIBE_ERRORS, SUBSCRIBE_OK, type SubscribeErrorCode } from "@/lib/alerts/messages";
import { SUBSCRIBE_LIMIT_PER_HOUR, confirmCapReached, noteConfirmCap, subscribe, type ConfirmCap } from "@/lib/alerts/subscribe";
import { isBot, normalizeRepo, parseSubscribeFields, type FieldErrors } from "@/lib/alerts/validate";
import { isSameOriginRequest } from "@/lib/auth/request";
import { emailConfigured } from "@/lib/email/send";
import { clientIp, rateLimit } from "@/lib/rate-limit";

// Route files may export only HTTP methods and segment config (Next.js checks this at build time).
export const dynamic = "force-dynamic";

const STATUS: Record<SubscribeErrorCode, number> = {
  "invalid-email": 400,
  "invalid-repo": 400,
  "bad-request": 400,
  forbidden: 403,
  "rate-limited": 429,
  error: 500,
  busy: 503,
  "not-configured": 503,
};

interface FailExtra {
  fields?: FieldErrors;
  repo?: string | null;
  retryAfterSeconds?: number;
}

function fail(req: Request, code: SubscribeErrorCode, extra: FailExtra = {}): Response {
  if (wantsJson(req)) {
    const res = json({ error: code, message: SUBSCRIBE_ERRORS[code], ...(extra.fields ? { fields: extra.fields } : {}) }, STATUS[code]);
    if (extra.retryAfterSeconds) res.headers.set("Retry-After", String(extra.retryAfterSeconds));
    return res;
  }
  const params = new URLSearchParams({ error: code });
  if (extra.repo) params.set("repo", extra.repo);
  return seeOther(`/alerts?${params.toString()}#watch`);
}

function ok(req: Request): Response {
  return wantsJson(req) ? json({ ok: true, message: SUBSCRIBE_OK }) : seeOther("/alerts?sent=1#watch");
}

export async function POST(req: Request): Promise<Response> {
  if (!isSameOriginRequest(req)) return fail(req, "forbidden");

  let data: Record<string, unknown>;
  try {
    data = await readFields(req);
  } catch (err) {
    if (err instanceof BodyError) return fail(req, "bad-request");
    throw err;
  }
  // Bots that fill the hidden field get the normal answer and nothing else.
  if (isBot(data)) return ok(req);

  const repo = normalizeRepo(data.repo) ?? null;
  const parsed = parseSubscribeFields(data);
  if (!parsed.ok) {
    return fail(req, parsed.errors.email ? "invalid-email" : "invalid-repo", { fields: parsed.errors, repo });
  }
  // No keys, no sign-ups: an address we cannot mail is not stored.
  if (!emailConfigured()) return fail(req, "not-configured", { repo });

  const rl = await rateLimit({ bucket: "alerts-subscribe", ip: clientIp(req.headers), limit: SUBSCRIBE_LIMIT_PER_HOUR, windowSeconds: 3600 });
  if (!rl.ok) return fail(req, "rate-limited", { repo, retryAfterSeconds: rl.retryAfterSeconds });

  let cap: ConfirmCap | null;
  try {
    cap = await confirmCapReached();
  } catch (err) {
    console.error("[breakdate] alerts: subscribe failed:", errorCode(err));
    return fail(req, "error", { repo });
  }
  if (cap) {
    const reached = cap;
    afterResponse("cap note", () => noteConfirmCap(reached));
    return fail(req, "busy", { repo, retryAfterSeconds: 3600 });
  }

  const fields = parsed.value;
  afterResponse("subscribe", async () => {
    const outcome = await subscribe(fields);
    if (outcome.status === "failed") console.warn(`[breakdate] alerts: confirm email not sent (${outcome.reason})`);
    else if (outcome.status === "capped") await noteConfirmCap(outcome.cap);
  });
  return ok(req);
}
