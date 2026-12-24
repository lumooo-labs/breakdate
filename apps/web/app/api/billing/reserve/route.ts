// POST /api/billing/reserve  $5 refundable licence-key reservation through Stripe Checkout.
// No sign-in needed; Checkout collects the email. Owner: web-billing-reports.
// Form posts get a 303 to Stripe, or back to /licence-keys?error=<code>. JSON gets {url} or {error, message}.
import { handleReserve } from "@/lib/billing/checkout";

export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  return handleReserve(req);
}
