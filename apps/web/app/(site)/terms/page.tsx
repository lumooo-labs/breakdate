// /terms. Owner: web-offers-legal. Adapted from the Basecamp open-source policies (CC BY 4.0, see
// POLICY_SOURCE in lib/public/legal.ts), rewritten to match what Breakdate does. Prices and plan
// limits come from lib/site.ts, the reservation rule from lib/public/reservation.ts, refunds as the
// pricing and licence-keys pages state them. The contracting party and the governing law come only
// from LEGAL_ENTITY_NAME and LEGAL_COUNTRY (lib/public/legal.ts): while either is empty, the page
// says "Legal details not set yet" in their place and DraftNotice shows its banner.
import type { Metadata } from "next";
import Link from "next/link";
import { formatDate } from "@breakdate/core";
import { DraftNotice } from "@/components/public/DraftNotice";
import pub from "@/components/public/public.module.css";
import { supportEmail } from "@/lib/public/billing";
import { LEGAL_NOT_SET, LEGAL_UPDATED, legalDetails, POLICY_SOURCE } from "@/lib/public/legal";
import { RESERVATION_TEST } from "@/lib/public/reservation";
import { pageMetadata } from "@/lib/public/seo";
import { formatUsd, PLANS, RESERVATION, SITE } from "@/lib/site";

export const metadata: Metadata = pageMetadata({
  title: "Terms",
  description:
    "The plain terms for using Breakdate: the open source tools, the website, the dashboard, payments, cancelling and refunds.",
  path: "/terms",
});

export default function TermsPage() {
  const email = supportEmail();
  const legal = legalDetails();
  const { fixnow } = PLANS;
  const reservation = formatUsd(RESERVATION.priceUsd);
  return (
    <div className={`container-narrow ${pub.page}`}>
      <div className={pub.intro}>
        <h1>Terms</h1>
        <p className={pub.lead}>The rules for using breakdate.dev, the dashboard and the paid plans, in plain words.</p>
        <p className={pub.small}>
          Last changed <time dateTime={LEGAL_UPDATED}>{formatDate(LEGAL_UPDATED)}</time>.
        </p>
        <DraftNotice>
          <p>Both will be named on this page before launch. The text may change until then.</p>
        </DraftNotice>
      </div>

      <div className="prose">
        <h2>Who these terms are with</h2>
        {legal ? (
          <p>
            These terms are an agreement between you and {legal.entity} (&quot;we&quot;, &quot;us&quot;). {SITE.name} is a {SITE.maker}{" "}
            product.
          </p>
        ) : (
          <p>
            <strong>{LEGAL_NOT_SET}</strong> {SITE.name} is a {SITE.maker} product. The company you make this agreement with will be named
            here.
          </p>
        )}
        <p>
          &quot;{SITE.name}&quot; or &quot;the service&quot; means breakdate.dev, the dashboard, client report links and the email alerts. By
          using them you agree to these terms. If you use them for a company, you agree for that company and confirm you are allowed to.
        </p>
        <p>
          We may change these terms. Every change is public in the <a href={SITE.repoUrl}>repo&apos;s history</a>. When a change is
          significant, we update the date at the top of this page and tell paying customers by email before it applies.
        </p>

        <h2>The open source tools</h2>
        <p>
          The dataset, scanner, CLI, GitHub Action and agent skill are released under the {SITE.licences.packages} licence. The website and
          dashboard code is {SITE.licences.web}. Those licences, not these terms, cover your use of the code. See the{" "}
          <a href={SITE.licensingUrl}>licensing file</a>.
        </p>
        <p>
          These terms cover the hosted service at breakdate.dev. If you run your own copy of the app, these terms do not apply to it, and you
          are responsible for it.
        </p>

        <h2>Your account</h2>
        <ul>
          <li>
            You sign in with your GitHub account. Keep it secure: we recommend two-factor sign-in on GitHub. We are not liable for losses when
            someone else uses your GitHub account.
          </li>
          <li>
            You are responsible for what happens under your account, including the repos you connect and the client names and report settings
            you enter.
          </li>
          <li>Only connect repos you are allowed to give a third party access to. If a repo belongs to a client, make sure they agree.</li>
        </ul>

        <h2>What Breakdate does, and what it does not</h2>
        <p>
          <strong>Dates can change.</strong> Breakdate shows shutdown dates that vendors publish, with a link to each source. Vendors can move a
          date or change their plans, and we may read a page after it has changed. Dates marked &quot;Reported, check vendor&quot; come from a
          community list. Check the vendor&apos;s page before you rely on a date for anything important.
        </p>
        <p>
          <strong>Fixes are yours to review.</strong> Breakdate suggests changes and, when you click, opens pull requests from its own GitHub
          App. It never pushes to your default branch. You decide what to merge, and you are responsible for testing your app before it goes
          live. A fix that follows the vendor&apos;s guide can still change how your app behaves.
        </p>
        <p>
          <strong>No AI writes the fixes.</strong> They come from fixed rules that follow each vendor&apos;s own migration guide, and the service
          does not send your code to any AI service.
        </p>

        <h2>Your code stays yours</h2>
        <p>
          You keep every right to your code and content. You allow us to read, scan and store them only as far as we need to run the service
          for you, as the <Link href="/privacy">privacy policy</Link> describes. We claim no ownership of them.
        </p>
        <p>We do not use your code or your data to train AI models, and we do not sell it.</p>
        <p>The names and logo link you put in client reports must be yours to use, or used with permission.</p>

        <h2>Using the service fairly</h2>
        <ul>
          <li>Use the web checker for public repos only, and within its rate limits.</li>
          <li>Do not try to break, overload or get around the limits or the security of the service.</li>
          <li>Do not use Breakdate to collect data from accounts or repos that are not yours.</li>
          <li>Do not mislead us or others, for example by pretending to be someone else.</li>
          <li>Do not use the service to break the law.</li>
        </ul>
        <p>We may limit, suspend or close accounts that break these rules. Unless the problem is urgent or harms others, we tell you first.</p>

        <h2>Plans and payment</h2>
        <ul>
          <li>
            Prices are on the <Link href="/pricing">pricing page</Link> in US dollars, and shown again before you pay. Stripe takes the payment.
          </li>
          <li>Monthly plans renew each month until you cancel.</li>
          <li>
            {fixnow.name} is a one-time payment of {formatUsd(fixnow.priceUsd)} for one private repo for {fixnow.days} days. It does not renew.
          </li>
          <li>If you got the founding price, it stays for as long as you keep the plan.</li>
          <li>If a plan&apos;s price changes, we tell you before it applies to you.</li>
        </ul>

        <h2>Cancelling</h2>
        <p>
          <strong>Cancel any time</strong> from the billing page in the dashboard: Manage billing opens Stripe&apos;s customer portal, where you
          cancel. No call, no email, no questions. You keep the plan until the end of the period you paid for, and you are not charged again.
        </p>
        <p>
          After that, your account is on the free plan and private repos are no longer covered. Your account and its data stay until you ask us
          to delete them.
        </p>

        <h2>Refunds</h2>
        <ul>
          <li>
            If you were charged by mistake, or {fixnow.name} could not scan or fix your repo, ask within {fixnow.days} days and we refund it in
            full.
          </li>
          <li>
            The {reservation} licence-keys reservation is refunded whenever you ask. If fewer than {RESERVATION_TEST.goal} people reserve by{" "}
            {formatDate(RESERVATION_TEST.deadline)}, everyone gets the {reservation} back without asking.
          </li>
          <li>
            {email ? (
              <>
                Ask at <a href={`mailto:${email}`}>{email}</a>. Every billing email gets a written reply.
              </>
            ) : (
              "Ask through the support email. It will be listed here before launch."
            )}
          </li>
        </ul>

        <h2>Changes to the service</h2>
        <p>
          We may change, add or remove features. If we stop the hosted service, we tell you first and refund the unused part of any prepaid
          period. The open source tools keep working without us.
        </p>

        <h2>Ending</h2>
        <p>
          You can stop using Breakdate at any time. To delete your account and its data, email us. The privacy policy says what we keep after
          that, and why.
        </p>

        <h2>No warranty</h2>
        <p>
          We work to keep Breakdate accurate and available, but we provide it as it is and as available. We do not promise that it finds every
          affected line, that every date is right, or that it is always online.
        </p>

        <h2>Limit of liability</h2>
        <p>
          As far as the law allows, we are not liable for indirect losses, such as lost profit or lost data, from using Breakdate. Our total
          liability is limited to what you paid us in the 12 months before the claim.
        </p>

        <h2>Law that applies</h2>
        {legal ? (
          <p>
            These terms are governed by the laws of {legal.country}. If the law where you live gives you rights that a contract cannot take away,
            you keep them.
          </p>
        ) : (
          <p>
            <strong>{LEGAL_NOT_SET}</strong> The country whose law applies will be named here.
          </p>
        )}

        <h2>Contact</h2>
        <p>
          {email ? (
            <>
              Questions about these terms: <a href={`mailto:${email}`}>{email}</a>.
            </>
          ) : (
            "The contact email will be listed here before launch."
          )}{" "}
          For anything else, open an <a href={SITE.issuesUrl}>issue on GitHub</a>. See also the <Link href="/privacy">privacy policy</Link>.
        </p>
      </div>

      <p className={`${pub.small} ${pub.section}`}>
        Adapted from the <a href={POLICY_SOURCE.url}>{POLICY_SOURCE.name}</a> / <a href={POLICY_SOURCE.licenceUrl}>{POLICY_SOURCE.licence}</a>.
      </p>
    </div>
  );
}
