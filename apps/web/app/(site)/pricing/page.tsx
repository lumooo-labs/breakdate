// /pricing. Owner: web-public. Plans and prices from lib/site.ts.
// Dynamic: founding seats left is read from billing on each request.
import type { Metadata } from "next";
import Link from "next/link";
import { Table, Td, Th } from "@/components/ui/Table";
import { FaqList } from "@/components/public/FaqList";
import { PlanCards } from "@/components/public/PlanCards";
import pub from "@/components/public/public.module.css";
import { foundingOpen, getFoundingSeatsLeft, supportEmail } from "@/lib/public/billing";
import { faqByIds } from "@/lib/public/faq";
import { pageMetadata } from "@/lib/public/seo";
import { FOUNDING, formatPlanPrice, PLANS, RESERVATION } from "@/lib/site";

export const dynamic = "force-dynamic";

export const metadata: Metadata = pageMetadata({
  title: "Pricing",
  description: `The CLI, GitHub Action, checker and alerts are free. ${PLANS.care.name} is ${formatPlanPrice(PLANS.care)} for ${PLANS.care.projects} projects with client reports. ${PLANS.agency.name} is ${formatPlanPrice(PLANS.agency)} for ${PLANS.agency.projects}. ${PLANS.fixnow.name} is ${formatPlanPrice(PLANS.fixnow)} for one private repo.`,
  path: "/pricing",
});

const yes = "Yes";
const no = "No";

export default async function PricingPage() {
  const foundingLeft = await getFoundingSeatsLeft();
  const email = supportEmail();
  const { free, care, agency, fixnow } = PLANS;
  const reports = (p: typeof care) => (p.clientReports === "branded" ? "Breakdate branded" : p.clientReports === "white-label" ? "Your name and logo" : no);

  return (
    <div className={`container ${pub.page}`}>
      <div className={pub.intro}>
        <h1>Free for your repos. Paid for client work.</h1>
        <p className={pub.lead}>The open source tools are free, and stay free. Prices in US dollars.</p>
      </div>

      <PlanCards foundingLeft={foundingLeft} />
      <p className={`${pub.small} ${pub.measure} ${pub.after}`}>
        You sign in with GitHub first, so the plan belongs to your account. Then Stripe takes the payment.
        {foundingOpen(foundingLeft) &&
          ` The founding price is applied at checkout while seats are left: $${FOUNDING.priceUsd} a month instead of $${care.priceUsd}, for as long as you keep the plan.`}
      </p>

      <section className={pub.section} aria-labelledby="compare">
        <h2 id="compare">Compare plans</h2>
        <Table caption="What each plan includes">
          <thead>
            <tr>
              <Th>&nbsp;</Th>
              <Th>{free.name}</Th>
              <Th>{care.name}</Th>
              <Th>{agency.name}</Th>
              <Th>{fixnow.name}</Th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <Th scope="row">Price</Th>
              <Td>{formatPlanPrice(free)}</Td>
              <Td>{formatPlanPrice(care)}</Td>
              <Td>{formatPlanPrice(agency)}</Td>
              <Td>{formatPlanPrice(fixnow)}</Td>
            </tr>
            <tr>
              <Th scope="row">Projects (repos) in the dashboard</Th>
              <Td>{free.projects} public</Td>
              <Td>{care.projects}</Td>
              <Td>{agency.projects}</Td>
              <Td>{fixnow.projects}, for {fixnow.days} days</Td>
            </tr>
            <tr>
              <Th scope="row">Private repos</Th>
              <Td>{free.privateRepos ? yes : no}</Td>
              <Td>{care.privateRepos ? yes : no}</Td>
              <Td>{agency.privateRepos ? yes : no}</Td>
              <Td>{fixnow.privateRepos ? yes : no}</Td>
            </tr>
            <tr>
              <Th scope="row">Client reports</Th>
              <Td>{no}</Td>
              <Td>{reports(care)}</Td>
              <Td>{reports(agency)}</Td>
              <Td>{no}</Td>
            </tr>
            <tr>
              <Th scope="row">Fix pull requests</Th>
              <Td>{yes}</Td>
              <Td>{yes}</Td>
              <Td>{yes}</Td>
              <Td>{yes}</Td>
            </tr>
            <tr>
              <Th scope="row">Weekly scan in the dashboard</Th>
              <Td>{yes}</Td>
              <Td>{yes}</Td>
              <Td>{yes}</Td>
              <Td>One full scan</Td>
            </tr>
            <tr>
              <Th scope="row">
                <Link href="/alerts">Email alerts</Link> for public repos
              </Th>
              <Td>{yes}</Td>
              <Td>{yes}</Td>
              <Td>{yes}</Td>
              <Td>{yes}</Td>
            </tr>
            <tr>
              <Th scope="row">CLI, GitHub Action, agent skill, web checker</Th>
              <Td>{yes}</Td>
              <Td>{yes}</Td>
              <Td>{yes}</Td>
              <Td>{yes}</Td>
            </tr>
          </tbody>
        </Table>
        <p className={`${pub.small} ${pub.measure}`}>
          Anyone can sign up for email alerts about a public GitHub repo on the <Link href="/alerts">alerts page</Link>. Projects in the dashboard
          also get emails 30, 7 and 1 day before their break date, private repos included while a plan or Fix-now pass covers them. Dashboard
          emails go to the email on your GitHub account.
        </p>
      </section>

      <div className={`${pub.section} ${pub.pair}`}>
      <section className={pub.stack} aria-labelledby="cancel">
        <h2 id="cancel">Cancelling and refunds</h2>
        <div className={`${pub.stack} ${pub.measure}`}>
          <p>
            <strong>Cancel any time</strong> from the billing page in the dashboard. No call, no email, no questions. You keep the plan until the
            end of the period you paid for, and you are not charged again.
          </p>
          <p>
            <strong>Refunds.</strong> If you were charged by mistake, or {fixnow.name} could not scan or fix your repo, ask within {fixnow.days}{" "}
            days and we refund it in full. The ${RESERVATION.priceUsd} <Link href="/licence-keys">licence-keys reservation</Link> is refunded
            whenever you ask.
          </p>
          <p>
            <strong>No surprises.</strong> Prices are shown before you pay, with no hidden fees. Payments go through Stripe, and your card details
            never reach Breakdate.
          </p>
          {/* Without SUPPORT_EMAIL the page names no address rather than printing server setup text. */}
          {email && (
            <p>
              Billing questions: <a href={`mailto:${email}`}>{email}</a>. Every billing email gets a written reply.
            </p>
          )}
        </div>
      </section>

      <section className={pub.stack} aria-labelledby="pricing-faq">
        <h2 id="pricing-faq">Questions about paying</h2>
        <FaqList
          items={faqByIds(["plans", "team", "account", "pull-requests", "upload", "open-source"], {
            founding: foundingOpen(foundingLeft),
            supportEmail: Boolean(email),
          })}
        />
      </section>
      </div>
    </div>
  );
}
