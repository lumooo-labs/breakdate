// Public check API (JSON). Owner: web-checker.
//
// POST /api/check  {"repo": "owner/name" or a github.com URL, "force"?: boolean}
//   Runs a check (or returns today's stored result for the same commit). For scripts and the CLI.
//   Content-Type must be application/json, so browsers on other sites cannot post it without CORS.
// GET  /api/check?repo=owner/name
//   The newest stored result, without a new check or any GitHub call. 404 if never checked.
//
// Status codes: 200 ok, 400 bad input, 403 private, 404 not found, 413 too large, 415 not JSON,
// 429 rate limited (Retry-After), 502 GitHub or server trouble. Errors: {"error": reason, "message": text}.
import { z } from "zod";
import { checkPublicRepo, getLatestPublicCheck, INVALID_REPO_MESSAGE, type CheckFailureReason, type CheckSuccess } from "@/lib/checker";
import { checkPayload } from "@/lib/checker/payload";
import { parseRepoInput } from "@/lib/checker/repo-name";
import { bodyText, readBodyLimited } from "@/lib/auth/request";
import { clientIp } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_BODY_CHARS = 4096;

const STATUS: Record<CheckFailureReason, number> = {
  invalid: 400,
  "not-found": 404,
  private: 403,
  "too-large": 413,
  "rate-limited": 429,
  error: 502,
};

const Body = z.object({ repo: z.string().min(1).max(300), force: z.boolean().optional() }).strict();

const NO_STORE = { "Cache-Control": "no-store" };

function error(status: number, reason: string, message: string, extra: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
  return Response.json({ ok: false, error: reason, message, ...extra }, { status, headers: { ...NO_STORE, ...headers } });
}

export async function POST(req: Request): Promise<Response> {
  const type = req.headers.get("content-type") ?? "";
  if (!/^application\/json\b/i.test(type.trim())) {
    return error(415, "unsupported-media-type", 'Send JSON with Content-Type: application/json, for example {"repo": "owner/name"}.');
  }
  const raw = await readBodyLimited(req, MAX_BODY_CHARS * 4);
  if (!raw.ok) {
    return raw.error === "too-large"
      ? error(413, "body-too-large", "The request body is too large.")
      : error(400, "bad-request", "Could not read the request body.");
  }
  const text = bodyText(raw.bytes);
  if (text.length > MAX_BODY_CHARS) return error(413, "body-too-large", "The request body is too large.");
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return error(400, "bad-json", "The request body is not valid JSON.");
  }
  const body = Body.safeParse(json);
  if (!body.success) return error(400, "invalid", `Send {"repo": "owner/name"} and optionally "force": true. ${INVALID_REPO_MESSAGE}`);

  const result = await checkPublicRepo(body.data.repo, { force: body.data.force === true, ip: clientIp(req.headers), origin: "api" });
  if (!result.ok) {
    const retry: Record<string, string> =
      result.reason === "rate-limited" && result.retryAfterSeconds ? { "Retry-After": String(result.retryAfterSeconds) } : {};
    return error(
      STATUS[result.reason],
      result.reason,
      result.message,
      result.retryAfterSeconds !== undefined ? { retryAfterSeconds: result.retryAfterSeconds } : {},
      retry,
    );
  }
  return Response.json(checkPayload(result), { headers: NO_STORE });
}

export async function GET(req: Request): Promise<Response> {
  const repo = new URL(req.url).searchParams.get("repo");
  const ref = parseRepoInput(repo);
  if (!ref) return error(400, "invalid", INVALID_REPO_MESSAGE);
  let latest: CheckSuccess | null;
  try {
    latest = await getLatestPublicCheck(ref.fullName);
  } catch {
    return error(502, "error", "Could not read stored results. Try again in a minute.");
  }
  if (!latest) return error(404, "not-checked", "This repo has not been checked yet. POST to /api/check to check it.");
  return Response.json(checkPayload(latest), { headers: NO_STORE });
}
