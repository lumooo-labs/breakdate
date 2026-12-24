// /faq. Owner: web-public. Answers live in lib/public/faq.ts.
// Stripe's support URL points here, so this page shows SUPPORT_EMAIL. The
// page is static: SUPPORT_EMAIL and STRIPE_COUPON_FOUNDING are read at build time, so changing
// either needs a redeploy. Without SUPPORT_EMAIL the page promises no support address; without the
// founding coupon it leaves the founding sentence out.
import type { Metadata } from "next";
import Link from "next/link";
import { DraftNotice } from "@/components/public/DraftNotice";
import { FaqList } from "@/components/public/FaqList";
import { JsonLd } from "@/components/public/JsonLd";
import pub from "@/components/public/public.module.css";
import { foundingOfferSetUp, supportEmail } from "@/lib/public/billing";
import { faqItems, faqJsonLd, type FaqItem } from "@/lib/public/faq";
import { pageMetadata } from "@/lib/public/seo";
import { SITE } from "@/lib/site";

export const metadata: Metadata = pageMetadata({
  title: "Questions",
  description:
    "What Breakdate changes in your code and what it never does, where the dates come from, how alerts work, what the plans cost and how to cancel.",
  path: "/faq",
});

const TOPICS: { id: FaqItem["topic"]; title: string }[] = [
  { id: "product", title: "The product" },
  { id: "fixes", title: "Fixes" },
  { id: "data", title: "Dates and errors" },
  { id: "privacy", title: "Your code and data" },
  { id: "billing", title: "Paying and cancelling" },
];

export default function FaqPage() {
  const email = supportEmail();
  const faq = faqItems({ founding: foundingOfferSetUp(), supportEmail: Boolean(email) });
  return (
    <div className={`container ${pub.page}`}>
      <JsonLd data={faqJsonLd(faq)} />
      <div className={pub.intro}>
        <h1>Questions</h1>
        <p className={pub.lead}>Short answers. If yours is not here, ask on GitHub and the answer gets added.</p>
        <p className={pub.small}>
          The billing and privacy answers are summaries. The <Link href="/privacy">privacy page</Link> and the <Link href="/terms">terms</Link> say
          more.
        </p>
        <DraftNotice />
      </div>
      {TOPICS.map((t) => {
        const items = faq.filter((f) => f.topic === t.id);
        if (items.length === 0) return null;
        return (
          <section key={t.id} className={pub.section} aria-labelledby={`t-${t.id}`}>
            <h2 id={`t-${t.id}`}>{t.title}</h2>
            <FaqList items={items} />
          </section>
        );
      })}
      <section className={pub.section} aria-labelledby="more">
        <h2 id="more">Still stuck?</h2>
        <p className={pub.measure}>
          Open an <a href={SITE.issuesUrl}>issue</a> or start a <a href={SITE.discussionsUrl}>discussion</a> on GitHub. There are no calls
          and no chat widget, on purpose: answers written once help everyone who asks later.
        </p>
        {email && (
          <p className={pub.measure}>
            Billing, refunds and data requests: <a href={`mailto:${email}`}>{email}</a>. Every billing email gets a written reply.
          </p>
        )}
      </section>
    </div>
  );
}
