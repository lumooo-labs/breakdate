// The handler behind GET /api/billing/return, where Stripe Checkout sends a buyer after paying.
// Owner: web-offers-legal (replaced the old lib/billing/return.ts). Kept beside route.ts
// because a route file may only export its HTTP methods and segment config; this file is not a route.
//
// The thank-you banner (/app/billing?checkout=success) shows only when all of these hold:
// - the URL carries a well-formed Checkout Session id (cs_test_... or cs_live_...),
// - Stripe is set up, the buyer is signed in, and the rate limit allows a Stripe call,
// - Stripe returns that session, it was made for this signed-in user, and its status is "complete".
// Then the session is applied with the webhook's own code (applyCheckoutSession), so the plan or
// pass shows at once; the webhook still arrives later and changes nothing. A complete session whose
// delayed payment is still pending also counts: the billing page then says the payment went to
// Stripe and the plan shows once Stripe confirms it.
//
// Anything else goes to /app/billing without the flag, so nobody sees a thank-you without buying.
// A signed-out buyer with a real-looking id signs in and comes back here, so the session is still
// checked before any thank-you.
import "server-only";
import { getCurrentUser, signInPath } from "@/lib/auth";
import { isConfigured } from "@/lib/billing/config";
import { describeStripeError, getStripe, type StripeApi } from "@/lib/billing/stripe";
import { applyCheckoutSession } from "@/lib/billing/webhook";
import type { User } from "@/lib/db/schema";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { localPath } from "@/lib/site";

export interface BillingReturnDeps {
  getUser?: () => Promise<User | null>;
  stripe?: () => StripeApi;
  now?: () => Date;
}

export const BILLING_PATH = "/app/billing";
export const SUCCESS_PATH = "/app/billing?checkout=success";
/** Stripe Checkout Session ids: "cs_test_..." or "cs_live_...". */
const SESSION_ID = /^cs_(test|live)_[A-Za-z0-9]{1,200}$/;

function redirect(path: string): Response {
  return new Response(null, { status: 303, headers: { Location: localPath(path), "Cache-Control": "no-store" } });
}

function logFailure(what: string, err: unknown): void {
  console.warn(`[breakdate] checkout return: ${what}:`, err instanceof Error && !("type" in err) ? err.name : describeStripeError(err));
}

export async function handleBillingReturn(req: Request, deps: BillingReturnDeps = {}): Promise<Response> {
  const sessionId = new URL(req.url).searchParams.get("session_id") ?? "";
  if (!SESSION_ID.test(sessionId) || !isConfigured("portal")) return redirect(BILLING_PATH);

  const user = await (deps.getUser ?? getCurrentUser)();
  if (!user) return redirect(signInPath(`/api/billing/return?session_id=${sessionId}`));

  const rl = await rateLimit({ bucket: "billing-return", ip: clientIp(req.headers), limit: 30, windowSeconds: 3600 });
  if (!rl.ok) return redirect(BILLING_PATH);

  let session;
  try {
    session = await (deps.stripe ?? getStripe)().checkout.sessions.retrieve(sessionId, { expand: ["subscription"] });
  } catch (err) {
    logFailure("could not read the session", err);
    return redirect(BILLING_PATH);
  }
  const owner = session.client_reference_id ?? session.metadata?.user_id;
  if (owner !== user.id || session.status !== "complete") return redirect(BILLING_PATH);

  try {
    await applyCheckoutSession(session, (deps.now ?? (() => new Date()))());
  } catch (err) {
    // Stripe confirmed the purchase, so the thank-you is true. The webhook applies it later.
    logFailure("could not apply the session", err);
  }
  return redirect(SUCCESS_PATH);
}
