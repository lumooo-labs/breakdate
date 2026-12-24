// POST /api/github/webhook  GitHub App webhooks. Owner: web-dashboard.
// 1. Verify X-Hub-Signature-256 over the raw body with GITHUB_APP_WEBHOOK_SECRET (constant time).
// 2. Skip deliveries already handled (X-GitHub-Delivery).
// 3. Handle installation, installation_repositories and pull_request; acknowledge the rest.
import { env } from "@/lib/env";
import { jsonError, readBodyLimited } from "@/lib/auth/request";
import { deliverySeen, handleWebhookEvent, MAX_WEBHOOK_BYTES, recordDelivery, verifyWebhookSignature } from "@/lib/dashboard/webhook";

export const dynamic = "force-dynamic";

const ok = (body: Record<string, unknown>) => Response.json({ ok: true, ...body }, { headers: { "Cache-Control": "no-store" } });

export async function POST(req: Request): Promise<Response> {
  let secret: string | undefined;
  try {
    secret = env().GITHUB_APP_WEBHOOK_SECRET;
  } catch {
    secret = undefined;
  }
  if (!secret) return jsonError(503, "not-configured", "Webhooks are not set up on this server.");

  const body = await readBodyLimited(req, MAX_WEBHOOK_BYTES);
  if (!body.ok) return jsonError(body.error === "too-large" ? 413 : 400, body.error);
  const raw = body.bytes;

  if (!verifyWebhookSignature(secret, raw, req.headers.get("x-hub-signature-256"))) {
    return jsonError(401, "bad-signature");
  }

  const event = req.headers.get("x-github-event") ?? "";
  const delivery = req.headers.get("x-github-delivery") ?? "";
  if (!/^[a-z_]{1,64}$/.test(event) || !/^[A-Za-z0-9-]{1,100}$/.test(delivery)) return jsonError(400, "bad-request");

  let payload: Record<string, unknown>;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(raw)) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return jsonError(400, "bad-request");
    payload = parsed as Record<string, unknown>;
  } catch {
    return jsonError(400, "bad-request");
  }

  if (await deliverySeen(delivery)) return ok({ duplicate: true });
  try {
    const outcome = await handleWebhookEvent(event, payload);
    await recordDelivery(delivery, event);
    return ok({ outcome });
  } catch (err) {
    // Not recorded, so GitHub's redelivery will try again.
    console.error("[breakdate] webhook failed:", event, err instanceof Error ? err.name : "unknown error");
    return jsonError(500, "server");
  }
}
