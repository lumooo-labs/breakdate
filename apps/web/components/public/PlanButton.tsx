// Starts checkout for a paid plan: a plain form POST, so it works without JavaScript.
// The billing area owns /api/billing/checkout and /api/billing/reserve. Owner: web-public.
import { SubmitButton } from "@/components/ui/SubmitButton";
import type { ButtonVariant } from "@/components/ui/Button";
import { onSale } from "@/lib/billing/config";
import pub from "./public.module.css";

export type CheckoutPlan = "care" | "agency" | "fixnow";

/** In place of a paid button while the site cannot take the payment (lib/billing/config.ts onSale). */
export function NotOnSale() {
  return <p className={pub.small}>Not on sale yet. The free tools work today.</p>;
}

export function PlanButton({
  plan,
  children,
  variant = "secondary",
}: {
  plan: CheckoutPlan;
  children: string;
  variant?: ButtonVariant;
}) {
  if (!onSale(plan)) return <NotOnSale />;
  return (
    <form method="post" action="/api/billing/checkout">
      <input type="hidden" name="plan" value={plan} />
      <SubmitButton variant={variant} fullWidth pendingLabel="Opening checkout...">
        {children}
      </SubmitButton>
    </form>
  );
}

export function ReserveButton({ children }: { children: string }) {
  if (!onSale("reservation")) return <NotOnSale />;
  return (
    <form method="post" action="/api/billing/reserve">
      <SubmitButton pendingLabel="Opening checkout...">{children}</SubmitButton>
    </form>
  );
}
