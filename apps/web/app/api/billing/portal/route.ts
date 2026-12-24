// POST /api/billing/portal  Open the Stripe Customer Portal (cancel, card, invoices). Owner: web-billing-reports.
import { handlePortal } from "@/lib/billing/checkout";

export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  return handlePortal(req);
}
