// POST /api/billing/checkout  Start Stripe Checkout for Care, Agency or Fix-now. Owner: web-billing-reports.
// Body (form or JSON): plan=care|agency|fixnow, and for Fix-now an optional repo=owner/name.
// Form posts get a 303 to Stripe, or back to /app/billing?error=<code>. JSON gets {url} or {error, message}.
import { handleCheckout } from "@/lib/billing/checkout";

export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  return handleCheckout(req);
}
