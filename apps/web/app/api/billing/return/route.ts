// GET /api/billing/return?session_id=cs_...  Where Stripe Checkout sends the buyer after paying.
// Shows the thank-you banner only for a session Stripe confirms for the signed-in buyer, then
// redirects to /app/billing. Owner: web-offers-legal. See ./handler.ts.
import { handleBillingReturn } from "./handler";

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  return handleBillingReturn(req);
}
