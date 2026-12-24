// /api/alerts/unsubscribe?token=...: the List-Unsubscribe address in every alert email. Owner: web-alerts.
//
// POST unsubscribes at once:
// - RFC 8058 one-click from a mail app (body "List-Unsubscribe=One-Click"): stops every email to
//   the address and answers 200 text. Mail apps send no cookies or Origin, so there is no
//   same-origin check; the 256-bit token is the credential.
// - The button on /alerts/unsubscribe (fields token and scope=watch|all): sends the browser back
//   to that page, which shows the result.
// GET never unsubscribes (mail scanners open links). It sends the browser to the page instead.
import { BodyError, errorCode, json, readFields, seeOther } from "@/lib/alerts/http";
import { unsubscribeByToken } from "@/lib/alerts/unsubscribe";

export const dynamic = "force-dynamic";

function pagePath(token: string, extra = ""): string {
  return `/alerts/unsubscribe?token=${encodeURIComponent(token)}${extra}`;
}

export async function GET(req: Request): Promise<Response> {
  const token = new URL(req.url).searchParams.get("token") ?? "";
  return seeOther(pagePath(token));
}

export async function POST(req: Request): Promise<Response> {
  const url = new URL(req.url);
  let data: Record<string, unknown>;
  try {
    data = await readFields(req, 2048);
  } catch (err) {
    if (err instanceof BodyError) return json({ error: "bad-request" }, 400);
    throw err;
  }
  const oneClick = data["List-Unsubscribe"] === "One-Click";
  const fromPage = !oneClick && typeof data.scope === "string";
  const token = (typeof data.token === "string" && data.token) || url.searchParams.get("token") || "";
  const scope = !oneClick && data.scope === "watch" ? "watch" : "all";

  let info;
  try {
    info = await unsubscribeByToken(token, scope);
  } catch (err) {
    console.error("[breakdate] alerts: unsubscribe failed:", errorCode(err));
    return fromPage ? seeOther(pagePath(token, "&error=1")) : json({ error: "error" }, 500);
  }
  if (fromPage) return seeOther(pagePath(token, `&done=${scope}`));
  if (!info) return json({ error: "invalid-token" }, 404);
  if (oneClick) {
    return new Response("Unsubscribed. Breakdate will not email this address again.\n", {
      status: 200,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
  return json({ ok: true, ...info });
}
