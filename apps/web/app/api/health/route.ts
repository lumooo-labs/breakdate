// GET /api/health: 200 once the server answers. Owner: web-scaffold.
// The host asks this before it sends visitors to a new version (Railway: Settings > Healthcheck Path). It says nothing about
// the database on purpose: a sleeping or slow database should not make the host restart the site.
export const dynamic = "force-dynamic";

export function GET(): Response {
  return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
