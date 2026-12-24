// /api/alerts/confirm: the Confirm button on /alerts/confirm. Owner: web-alerts.
//
// POST (field "token") turns the sign-up on. Only a button press on our own page does this:
// mail scanners open links with GET, so GET never confirms and sends the browser to the page.
// A plain form post goes back to /alerts/confirm, which shows the result. With
// "Accept: application/json" it answers JSON instead.
import { confirmByToken } from "@/lib/alerts/confirm";
import { BodyError, errorCode, json, readFields, seeOther, wantsJson } from "@/lib/alerts/http";
import { isSameOriginRequest } from "@/lib/auth/request";

export const dynamic = "force-dynamic";

function pagePath(token: string, extra = ""): string {
  return `/alerts/confirm?token=${encodeURIComponent(token)}${extra}`;
}

export async function GET(req: Request): Promise<Response> {
  const token = new URL(req.url).searchParams.get("token") ?? "";
  return seeOther(pagePath(token));
}

export async function POST(req: Request): Promise<Response> {
  const asJson = wantsJson(req);
  let data: Record<string, unknown>;
  try {
    data = await readFields(req, 2048);
  } catch (err) {
    if (err instanceof BodyError) return asJson ? json({ error: "bad-request" }, 400) : seeOther("/alerts/confirm?error=1");
    throw err;
  }
  const token = typeof data.token === "string" ? data.token : "";
  if (!isSameOriginRequest(req)) return asJson ? json({ error: "forbidden" }, 403) : seeOther(pagePath(token, "&error=1"));

  let result;
  try {
    result = await confirmByToken(token);
  } catch (err) {
    console.error("[breakdate] alerts: confirm failed:", errorCode(err));
    return asJson ? json({ error: "error" }, 500) : seeOther(pagePath(token, "&error=1"));
  }
  if (asJson) {
    if (result.status === "invalid") return json({ error: "invalid-token" }, 404);
    if (result.status === "expired") return json({ error: "expired" }, 410);
    return json({ ok: true, ...result });
  }
  const done = result.status === "confirmed" || result.status === "already";
  return seeOther(pagePath(token, done ? "&done=1" : ""));
}
