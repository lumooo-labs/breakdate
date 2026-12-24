// /privacy. Owner: web-offers-legal. Adapted from the Basecamp open-source policies (CC BY 4.0, see
// POLICY_SOURCE in lib/public/legal.ts), rewritten so every fact matches the code:
// lib/db/schema (what is stored; checker.ts keeps a fix preview diff; dashboard.ts keeps counts only
// for repo previews and no payload for webhook deliveries; billing.ts keeps payment rows with the user
// set to null when an account is deleted and only hashes of report tokens), lib/auth (two cookies,
// encrypted tokens, email from GET /user/emails), lib/rate-limit.ts (hashed IPs, about two days),
// lib/metrics.ts (daily counts), lib/alerts/cron.ts (retention, via lib/public/privacy-facts.ts).
// lib/billing/checkout.ts (what checkout sends Stripe), lib/alerts/unsubscribe.ts (watches are kept,
// marked stopped). The page test checks the numbers and these facts against that code. The company comes only from
// LEGAL_ENTITY_NAME and LEGAL_COUNTRY (lib/public/legal.ts); while either is empty the page says
// "Legal details not set yet" and DraftNotice shows its banner.
import type { Metadata } from "next";
import Link from "next/link";
import { formatDate } from "@breakdate/core";
import { Table, Td, Th } from "@/components/ui/Table";
import { DraftNotice } from "@/components/public/DraftNotice";
import pub from "@/components/public/public.module.css";
import { supportEmail } from "@/lib/public/billing";
import { LEGAL_NOT_SET, LEGAL_UPDATED, legalDetails, POLICY_SOURCE } from "@/lib/public/legal";
import { ALERT_RETENTION, PROCESSORS } from "@/lib/public/privacy-facts";
import { pageMetadata } from "@/lib/public/seo";
import { SITE } from "@/lib/site";

export const metadata: Metadata = pageMetadata({
  title: "Privacy",
  description:
    "What Breakdate stores and why: no code from the CLI, no tracking cookies, no third-party analytics, no AI training on your code.",
  path: "/privacy",
});

export default function PrivacyPage() {
  const email = supportEmail();
  const legal = legalDetails();
  const contact = email ? (
    <>
      {" "}
      Email <a href={`mailto:${email}`}>{email}</a>.
    </>
  ) : (
    " The contact email will be listed here before launch."
  );
  return (
    <div className={`container-narrow ${pub.page}`}>
      <div className={pub.intro}>
        <h1>Privacy</h1>
        <p className={pub.lead}>
          Short version: the CLI and the GitHub Action send nothing to us. The website keeps only what it needs to work. No tracking cookies, no
          third-party analytics, no ads.
        </p>
        <p className={pub.small}>
          Last changed <time dateTime={LEGAL_UPDATED}>{formatDate(LEGAL_UPDATED)}</time>.
        </p>
        <DraftNotice>
          <p>The company that runs breakdate.dev will be named on this page before launch. The text may change until then.</p>
        </DraftNotice>
      </div>

      <div className="prose">
        <h2>Who we are</h2>
        {legal ? (
          <p>
            {SITE.name} is a {SITE.maker} product. &quot;We&quot; on this page means {legal.entity}, which runs breakdate.dev.
          </p>
        ) : (
          <p>
            <strong>{LEGAL_NOT_SET}</strong> {SITE.name} is a {SITE.maker} product. The company that runs breakdate.dev will be named here.
          </p>
        )}
        <p>
          Our rule is to collect only what we need to run the service. We never sell your data, and we do not use it for ads. If you run your own
          copy of the open source app, you are responsible for your copy.
        </p>

        <h2>The CLI, the GitHub Action and the agent skill</h2>
        <p>
          They read your code where it already is, on your machine or on the CI runner, and send nothing to us. There is no telemetry. The one
          command that goes online is <code>breakdate rescue</code>, which calls OpenAI with your own API key to save a fine-tune&apos;s answers.
          It talks to OpenAI only, and never prints or stores your key.
        </p>
        <p>
          If you install the skill with the skills CLI, that installer is a separate open source tool. It sends anonymous install counts to its
          own site. Set <code>DISABLE_TELEMETRY=1</code> to turn that off.
        </p>

        <h2>The web checker</h2>
        <p>
          It only reads public GitHub repos. It downloads the repo archive from GitHub, scans it in memory and keeps the result: the repo name, the
          commit, file names, line numbers, the model IDs it found, their dates, and a short fix preview (the lines it would change, with a few
          lines around each). That is what makes a result link shareable. It does not keep a copy of the repo.
        </p>

        <h2>If you sign in</h2>
        <p>Signing in uses your GitHub account. We store:</p>
        <ul>
          <li>Your GitHub user ID, username and avatar link, and when you last signed in.</li>
          <li>
            Your email address: the public one on your GitHub profile or, if it shows none, your primary verified address. The Breakdate GitHub
            App reads it with GitHub&apos;s read-only Email addresses permission, so it cannot change your addresses. We use it for the dashboard
            emails, which you can turn off for each project, and to fill in the email on Stripe&apos;s checkout page when you buy. If GitHub
            later stops sharing an address, we keep the last one we had until you ask us to remove it.
          </li>
          <li>
            The GitHub tokens that let Breakdate see which repos you gave the Breakdate GitHub App. They are encrypted before they are stored.
          </li>
          <li>
            The repos you add, the client names you type, and the scan results for those repos: file names, line numbers and the model IDs found.
          </li>
          <li>Client report settings you enter, such as an agency name, a logo link and a colour.</li>
          <li>For each fix pull request Breakdate opened for you: the repo, its number, the branch and whether it is open, merged or closed.</li>
        </ul>
        <p>
          We do not keep a copy of your code. Dashboard scans read the files from GitHub, scan them in memory and keep only the results above. A
          prepared fix is built when you ask for it and goes to GitHub as a pull request only when you click. A look at a private repo your plan
          does not cover yet keeps only the repo name and counts: no code, no diff and no file names.
        </p>
        <p>
          When you make a client report link, we store only a hash of the secret part of the link, so a copy of our database does not reveal
          working links. Anyone who has a link can open that report, so share it only with your client. You can revoke a link at any time.
        </p>
        <p>
          Fix pull requests are opened by the Breakdate GitHub App, and only after you click. The app can only reach the repos you chose when you
          installed it, and you can remove it in your GitHub settings at any time. While the app is installed, we keep the installation&apos;s ID
          and the name of the GitHub account it is on. Removing the app deletes that record.
        </p>

        <h2>Email alerts and the Switch List</h2>
        <p>
          We store your email address, the public repos you ask us to watch, and whether you confirmed. We send one email to confirm. After that
          you get emails before the dates that break a watched repo, one when a weekly check finds new lines that break, and the weekly Switch
          List if you signed up for it. Every alert email and every Switch List email has a one-click unsubscribe. We use your address only
          for these emails.
        </p>
        <ul>
          <li>
            We keep a log of which emails went out and when. It holds no addresses and no email text, and we delete each entry after{" "}
            {ALERT_RETENTION.emailLogDays} days (about 13 months).
          </li>
          <li>Addresses that never confirm are deleted after {ALERT_RETENTION.unconfirmedDays} days.</li>
          <li>
            If you stop all emails, we keep your address on a do-not-email list, with the repos you watched marked as stopped, only so we
            never email it again by mistake.
          </li>
          <li>Resend sends the emails for us. They have no tracking pixels and no tracked links.</li>
        </ul>

        <h2>Payments</h2>
        <p>
          Stripe handles payments. Your card details go to Stripe and never reach us. When you start a checkout, we send Stripe your Breakdate
          account ID, so the payment can be matched to your account, and for Fix-now the repo name, if you typed one. If Stripe does not know
          you yet, we also send the email from your GitHub account to fill in its form. We store your Stripe customer ID, what you bought, the
          amount and its status, so the dashboard knows your plan and refunds can be matched to payments. Manage billing in the dashboard
          opens Stripe&apos;s customer portal, where you cancel.
        </p>

        <h2>Abuse limits and counting</h2>
        <p>
          To stop one visitor from overloading the site, we count requests per IP address on the checker, alert sign-ups, checkout and client
          report links. We never store your IP address: we store a keyed hash of it, and the key changes every day, so yesterday&apos;s hashes cannot be matched to today&apos;s. These counters are deleted after
          about two days.
        </p>
        <p>
          To see whether the site is useful, we count events per day, such as checks run, badges shown, sign-ups and checkouts. These are daily
          totals with no names, IP addresses, repos or user IDs in them.
        </p>

        <h2>Cookies</h2>
        <p>
          A cookie is a small piece of text your browser keeps for a site. Two, both needed to sign in, and none for tracking:
        </p>
        <ul>
          <li>A session cookie that keeps you signed in for up to 30 days. Signing out deletes it.</li>
          <li>A short-lived cookie during GitHub sign-in that guards against forged sign-in links. It lasts 10 minutes.</li>
        </ul>
        <p>If you never start signing in, the site sets no cookies.</p>

        <h2>No AI training</h2>
        <p>
          We do not use your code or your data to train AI models. The service does not send your code to any AI service: the scanner and the
          fixer are fixed rules, not an AI model.
        </p>

        <h2>Who else handles data</h2>
        <p>These companies process data for breakdate.dev. Each keeps it under its own privacy policy, linked below.</p>
        <Table caption="Companies that process data for breakdate.dev">
          <thead>
            <tr>
              <Th>Company</Th>
              <Th>What for</Th>
              <Th>What it receives</Th>
            </tr>
          </thead>
          <tbody>
            {PROCESSORS.map((p) => (
              <tr key={p.name}>
                <Th scope="row">
                  <a href={p.policy} rel="noopener">
                    {p.name}
                  </a>
                </Th>
                <Td>{p.role}</Td>
                <Td>{p.gets}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
        <p>We do not sell data, and we do not use it for ads.</p>

        <h2>When a person looks at your data</h2>
        <p>Nobody reads your account data or scan results, except:</p>
        <ul>
          <li>To help with a support request you make. We ask before we look.</li>
          <li>To fix an error that stops an automated job, such as a scan. We look at as little as we can.</li>
          <li>To look into a break of the fair use rules in the <Link href="/terms">terms</Link>.</li>
          <li>When the law requires it. Unless the law forbids it, we tell you before we share your data.</li>
        </ul>
        <p>If the business that runs Breakdate is sold or merges with another, we tell you before your data moves under a different policy.</p>

        <h2>Your rights</h2>
        <p>Wherever you live, you can ask us to:</p>
        <ul>
          <li>tell you what we hold about you and how we use it,</li>
          <li>give you a copy in a form you can take elsewhere,</li>
          <li>correct it,</li>
          <li>delete it, or delete your whole account,</li>
          <li>stop or limit a use of it that you object to.</li>
        </ul>
        <p>
          We may ask you to sign in with GitHub first, to check the request comes from you. Deleting some data can stop parts of the service from
          working for you. You can also complain to the data protection authority where you live.{contact}
        </p>

        <h2>Keeping and deleting</h2>
        <ul>
          <li>
            Account data: while you have an account. Removing a project deletes its scan results. Deleting your account deletes the rest of what
            &quot;If you sign in&quot; lists.
          </li>
          <li>
            We keep records of one-off payments (Fix-now and the licence-keys reservation: what was bought, the amount, its status,
            Stripe&apos;s IDs and, for Fix-now, the repo name) after an account is deleted, because refunds and our accounts need them. The
            link to your Breakdate account is removed, but Stripe&apos;s customer ID in them still matches Stripe&apos;s own records.
            Subscription records are deleted with the account. Stripe keeps its own records under its policy.
          </li>
          <li>
            Alert sign-ups: until you unsubscribe. After that we keep the address and its watches, marked as stopped, so they are never
            emailed again. Unconfirmed addresses go after {ALERT_RETENTION.unconfirmedDays} days, the log of sent emails after{" "}
            {ALERT_RETENTION.emailLogDays} days.
          </li>
          <li>Abuse limit counters: about two days.</li>
          <li>GitHub webhook deliveries: their ID and event name for 30 days, so a repeated delivery is not handled twice. No content.</li>
          <li>
            Checker results: no set end date, so result links keep working. They hold only what the public repo already shows. If you own the
            repo, ask and we remove them.
          </li>
          <li>Deleted data can stay in our database provider&apos;s restore copies for a short time before those expire.</li>
        </ul>

        <h2>Where data is kept</h2>
        <p>
          breakdate.dev and its database are hosted in the United States. If you use Breakdate from another country, your data goes to the
          United States. The other companies in the table above handle data where their own policies say.
        </p>

        <h2>How we protect data</h2>
        <ul>
          <li>Pages are served over HTTPS.</li>
          <li>GitHub tokens are encrypted with AES-256-GCM before they are stored.</li>
          <li>Report links, confirm links and unsubscribe links are stored only as hashes.</li>
          <li>IP addresses are never stored.</li>
        </ul>

        <h2>Changes and questions</h2>
        <p>
          When this page changes, the change is in the public <a href={SITE.repoUrl}>repo&apos;s history</a>, so you can see exactly what changed
          and when. When a change is significant, we update the date at the top. See also the <Link href="/terms">terms</Link>.{contact}
        </p>
      </div>

      <p className={`${pub.small} ${pub.section}`}>
        Adapted from the <a href={POLICY_SOURCE.url}>{POLICY_SOURCE.name}</a> / <a href={POLICY_SOURCE.licenceUrl}>{POLICY_SOURCE.licence}</a>.
      </p>
    </div>
  );
}
