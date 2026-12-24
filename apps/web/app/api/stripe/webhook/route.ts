// POST /api/stripe/webhook  Stripe events. Owner: web-billing-reports.
// The signature is verified on the raw body with STRIPE_WEBHOOK_SECRET. See lib/billing/webhook.ts.
import { handleStripeWebhook } from "@/lib/billing/webhook";

export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  return handleStripeWebhook(req);
}
