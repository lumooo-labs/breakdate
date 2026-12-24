// /signin  Sign in with GitHub. Owner: web-scaffold.
// A buyer who clicked a paid button arrives with returnTo /app/billing?plan=<plan> (or the Fix-now
// path): the page names that plan and its price, so the click visibly worked.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ButtonLink } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { getSession } from "@/lib/auth/user";
import { safeReturnTo } from "@/lib/auth/return-to";
import { signInErrorMessage } from "@/lib/auth/signin-errors";
import { features } from "@/lib/env";
import { foundingOpen, getFoundingSeatsLeft } from "@/lib/public/billing";
import { FOUNDING, formatUsd, PLANS } from "@/lib/site";
import styles from "./signin.module.css";

export const metadata: Metadata = { title: "Sign in", robots: { index: false } };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

type PaidPick = "care" | "agency" | "fixnow";

/** The paid plan named in a safe returnTo path (?plan=care|agency|fixnow), if any. */
function pickedPlan(returnTo: string): PaidPick | undefined {
  const plan = new URL(returnTo, "https://return-to.invalid").searchParams.get("plan");
  return plan === "care" || plan === "agency" || plan === "fixnow" ? plan : undefined;
}

/** "You picked Care, $29 a month. ..." with the price checkout will charge. */
function pickedLead(plan: PaidPick, foundingLeft: number | null): string {
  if (plan === "fixnow") {
    return `You picked ${PLANS.fixnow.name}, ${formatUsd(PLANS.fixnow.priceUsd)} once. Sign in with GitHub, then pick the repo: Breakdate shows what it can fix before you pay.`;
  }
  const p = PLANS[plan];
  const price =
    plan === FOUNDING.plan && foundingOpen(foundingLeft)
      ? `${formatUsd(FOUNDING.priceUsd)} a month for life (founding price)`
      : `${formatUsd(p.priceUsd)} a month`;
  return `You picked ${p.name}, ${price}. Sign in with GitHub, then Stripe shows the price again before you pay.`;
}

export default async function SignInPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const returnTo = safeReturnTo(first(params.returnTo));
  const errorCode = first(params.error);
  const configured = features.githubSignIn();
  // When sign-in is not set up, the warning below says so; do not repeat it as an error.
  const error = configured || errorCode !== "not-configured" ? signInErrorMessage(errorCode) : null;

  if (!error && (await getSession())) redirect(returnTo);
  const picked = pickedPlan(returnTo);
  const foundingLeft = picked === FOUNDING.plan ? await getFoundingSeatsLeft() : null;

  return (
    <div className={`container ${styles.wrap}`}>
      <h1>Sign in to Breakdate</h1>
      <p className={styles.lead}>
        {picked ? pickedLead(picked, foundingLeft) : "Use your GitHub account. New here? The same button creates your account."}
      </p>
      {error && (
        <Callout tone="danger" role="alert" title="You are not signed in.">
          <p>{error}</p>
        </Callout>
      )}
      {configured ? (
        <div>
          <ButtonLink href={`/api/auth/login?returnTo=${encodeURIComponent(returnTo)}`}>Continue with GitHub</ButtonLink>
        </div>
      ) : (
        <Callout tone="warning" title="Sign-in is not set up on this server yet.">
          <p>The owner needs to add the GitHub App settings. The checker and the open source tools work without an account.</p>
        </Callout>
      )}
      <ul className={styles.points}>
        {picked && <li>New here? The same button creates your account.</li>}
        <li>
          Signing in shares your GitHub username, avatar and email address (your public one, or else your primary verified address, read-only)
          with Breakdate.
        </li>
        <li>Repository access is a separate step: you pick the repos when you install the Breakdate GitHub App, and you can remove it at any time.</li>
        <li>
          {picked === "fixnow"
            ? "Pay once. No subscription."
            : picked
              ? "Cancel any time from the billing page."
              : `The free plan watches up to ${PLANS.free.projects} public repos.`}
        </li>
      </ul>
    </div>
  );
}
