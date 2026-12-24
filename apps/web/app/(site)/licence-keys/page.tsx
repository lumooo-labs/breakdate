// /licence-keys: the $5 reservation test for an open source licence key service. Owner: web-public.
// Nothing is built yet. The count shows only when billing can return a real number.
import type { Metadata } from "next";
import { formatDate } from "@breakdate/core";
import { ConfidenceBadge } from "@/components/ui/Badge";
import { Callout } from "@/components/ui/Callout";
import { Card } from "@/components/ui/Card";
import { Countdown, todayUtc } from "@/components/ui/Countdown";
import { ReserveButton } from "@/components/public/PlanButton";
import pub from "@/components/public/public.module.css";
import { billingErrorMessage } from "@/lib/billing/messages";
import { getReservationCount, supportEmail } from "@/lib/public/billing";
import { lemonSqueezyShutdown, RESERVATION_TEST } from "@/lib/public/reservation";
import { pageMetadata } from "@/lib/public/seo";
import { RESERVATION } from "@/lib/site";

export const dynamic = "force-dynamic";

const ls = lemonSqueezyShutdown();

export const metadata: Metadata = pageMetadata({
  title: "Licence keys after Lemon Squeezy",
  description: ls
    ? `Lemon Squeezy stops processing payments on ${formatDate(ls.date)}, and licence keys hosted there stop working. Reserve an open source licence key service for $${RESERVATION.priceUsd}, refundable.`
    : `Reserve an open source licence key service for $${RESERVATION.priceUsd}, refundable.`,
  path: "/licence-keys",
});

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function LicenceKeysPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  // /api/billing/reserve sends people back here with ?reserved=1, ?cancelled=1 or ?error=<code>.
  // Only fixed texts are shown, never text from the URL.
  const reserved = first(params.reserved) === "1";
  const cancelled = first(params.cancelled) === "1";
  const error = billingErrorMessage(first(params.error), "reservation");
  const today = todayUtc();
  const count = await getReservationCount();
  const email = supportEmail();
  const deadline = formatDate(RESERVATION_TEST.deadline);
  const open = today <= RESERVATION_TEST.deadline;

  return (
    <div className={`container ${pub.page}`}>
      <div className={pub.intro}>
        <h1>Licence keys after Lemon Squeezy</h1>
        {ls ? (
          <p className={pub.lead}>
            Lemon Squeezy stops processing payments on <time dateTime={ls.date}>{formatDate(ls.date)}</time>. After that date, licence keys,
            files and links hosted on it can no longer be reached. If your app checks a Lemon Squeezy licence key, that check stops working.
          </p>
        ) : (
          <p className={pub.lead}>If your app checks licence keys hosted by a payment platform that is closing, those checks stop working.</p>
        )}
        {ls && (
          <p className={pub.small}>
            <Countdown date={ls.date} today={today} confidence={ls.confidence} sourceUrl={ls.sources[0]?.url} />
          </p>
        )}
      </div>

      <section className={pub.section} aria-labelledby="what">
        <h2 id="what">What we would build</h2>
        <div className={`${pub.stack} ${pub.measure}`}>
          <p>
            An open source licence key service you can run yourself, or let us host. Lemon Squeezy&apos;s suggested move, Stripe Managed
            Payments, does not deliver licence keys, so sellers need something in between.
          </p>
          <ul>
            <li>Create a key when a sale comes in through Stripe.</li>
            <li>Let your app activate, check and deactivate a key with one small API call.</li>
            <li>Bring over existing keys from an export, so customers keep the keys they have.</li>
            <li>Open source like the rest of Breakdate, so you can move it or run it yourself.</li>
          </ul>
          <p>Nothing is built yet. We build it only if enough sellers ask for it with a payment.</p>
        </div>
      </section>

      <section className={pub.section} aria-labelledby="deal">
        <h2 id="deal">The deal</h2>
        <Card className={pub.measure}>
          <div className={pub.stack}>
            <p>
              <strong>Reserve for ${RESERVATION.priceUsd}.</strong> It is a reservation, not a purchase.
            </p>
            <ul>
              <li>
                We build it only if {RESERVATION_TEST.goal} people reserve by {deadline}.
              </li>
              <li>If fewer than {RESERVATION_TEST.goal} do, we refund everyone the ${RESERVATION.priceUsd}. You do not need to ask.</li>
              <li>Changed your mind? Ask any time and we refund the ${RESERVATION.priceUsd}.</li>
              <li>If it goes ahead, we email you at the address you give at checkout when it is ready to try.</li>
            </ul>
            {reserved && (
              <Callout tone="success" role="status" title="Thank you for reserving.">
                <p>
                  Stripe emails your receipt. If fewer than {RESERVATION_TEST.goal} people reserve by {deadline}, your ${RESERVATION.priceUsd} comes
                  back without you asking.
                </p>
              </Callout>
            )}
            {cancelled && (
              <Callout tone="info" role="status">
                <p>Checkout was cancelled. Nothing was charged.</p>
              </Callout>
            )}
            {error && (
              <Callout tone="danger" role="alert" title="The reservation did not go through.">
                <p>{error}</p>
              </Callout>
            )}
            {count !== null && (
              <p>
                <strong>
                  {count} of {RESERVATION_TEST.goal}
                </strong>{" "}
                reserved so far.
              </p>
            )}
            {open ? (
              <div>
                <ReserveButton>{`Reserve for $${RESERVATION.priceUsd}`}</ReserveButton>
              </div>
            ) : (
              <Callout tone="info" title="Reservations closed on the deadline.">
                <p>If you reserved and it did not go ahead, your ${RESERVATION.priceUsd} is refunded. You do not need to ask.</p>
              </Callout>
            )}
            <p className={pub.small}>
              Payment through Stripe. {email ? <>Refund requests: <a href={`mailto:${email}`}>{email}</a>.</> : "Refunds through the support email."}
            </p>
          </div>
        </Card>
      </section>

      {ls && (
        <section className={pub.section} aria-labelledby="meanwhile">
          <h2 id="meanwhile">What to do now</h2>
          <div className={`${pub.stack} ${pub.measure}`}>
            <p>Whatever you decide, export your customers, orders and licence keys from Lemon Squeezy before {formatDate(ls.date)}.</p>
            {ls.alternatives && ls.alternatives.length > 0 && (
              <ul>
                {ls.alternatives.map((a) => (
                  <li key={a.url}>
                    <a href={a.url} rel="noopener">
                      {a.name}
                    </a>
                    {a.note ? `: ${a.note}` : ""}
                  </li>
                ))}
              </ul>
            )}
            <p className={pub.small}>
              Source: {ls.sources.map((s, i) => (
                <span key={s.url}>
                  {i > 0 ? "; " : ""}
                  <a href={s.url} rel="noopener">
                    {s.title}
                  </a>
                </span>
              ))}{" "}
              <ConfidenceBadge confidence={ls.confidence} />
            </p>
          </div>
        </section>
      )}
    </div>
  );
}
