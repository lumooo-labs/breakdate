// /calendar: every upcoming break date by month, with filters, plus what was switched off lately.
// Owner: web-public; page weight: web-weight. Dynamic: it reads ?provider= and ?kind=, and days left
// change daily. Each entry is one line (title, confidence, source link); its details are on
// /calendar/[id], so the whole list stays small on a phone.
import type { Metadata } from "next";
import Link from "next/link";
import { DATA_AS_OF, events } from "@breakdate/data";
import { formatDate } from "@breakdate/core";
import { Button } from "@/components/ui/Button";
import { Countdown, todayUtc } from "@/components/ui/Countdown";
import { EmptyState } from "@/components/ui/EmptyState";
import { Field, Select } from "@/components/ui/Field";
import { EventDayList } from "@/components/public/DateLists";
import { eventDays } from "@/components/public/date-list-data";
import styles from "@/components/public/Calendar.module.css";
import pub from "@/components/public/public.module.css";
import {
  filterEvents,
  groupByMonth,
  kindOptions,
  parseCalendarFilter,
  providerOptions,
  recentlyPast,
  upcomingEvents,
} from "@/lib/public/events";
import { kindLabel, providerLabel } from "@/lib/public/providers";
import { pageMetadata } from "@/lib/public/seo";

export const dynamic = "force-dynamic";

export const metadata: Metadata = pageMetadata({
  title: "Break calendar: AI model and API shutdown dates",
  description:
    "Every upcoming AI model shutdown and developer service switch-off we track, from OpenAI, Azure OpenAI, Anthropic, Google, Mistral, Amazon Bedrock and more. Each date has its source.",
  path: "/calendar",
  feeds: { rss: "/feed.xml", ics: "/calendar.ics" },
});

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const RECENT_DAYS = 60;

export default async function CalendarPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const today = todayUtc();
  const filter = parseCalendarFilter(params, events);
  const upcomingAll = upcomingEvents(events, today);
  const upcoming = filterEvents(upcomingAll, filter);
  const recent = filterEvents(recentlyPast(events, today, RECENT_DAYS), filter);
  const months = groupByMonth(upcoming);
  const filtered = Boolean(filter.provider || filter.kind);
  const nextDate = upcoming[0]?.date;

  return (
    <div className={`container ${pub.page}`}>
      <div className={pub.intro}>
        <h1>Break calendar</h1>
        <p className={pub.lead}>
          Every AI model, API feature and developer service we know will stop working or change price: {upcomingAll.length} entries
          from today on. Each one links to the vendor page it came from and to its own page with the details.
        </p>
        <p className={pub.small}>
          &quot;Official&quot; means we read the date on the vendor&apos;s own page. &quot;Reported, check vendor&quot; means it comes from a
          community list, so confirm it before you plan around it. Data as of <time dateTime={DATA_AS_OF}>{formatDate(DATA_AS_OF)}</time>.
        </p>
        <div className={styles.subscribe}>
          <a href="/calendar.ics">Add to your calendar (.ics)</a>
          <a href="/feed.xml">RSS feed</a>
          <Link href="/alerts">Email alerts: your repo or the weekly Switch List</Link>
        </div>
      </div>

      <form method="get" action="/calendar" className={styles.filters} aria-label="Filter the calendar">
        <Field id="f-provider" label="Provider" className={styles.filter}>
          <Select id="f-provider" name="provider" defaultValue={filter.provider ?? ""}>
            <option value="">All providers</option>
            {providerOptions(upcomingAll).map((o) => (
              <option key={o.value} value={o.value}>
                {o.label} ({o.count})
              </option>
            ))}
          </Select>
        </Field>
        <Field id="f-kind" label="Kind" className={styles.filter}>
          <Select id="f-kind" name="kind" defaultValue={filter.kind ?? ""}>
            <option value="">All kinds</option>
            {kindOptions(upcomingAll).map((o) => (
              <option key={o.value} value={o.value}>
                {o.label} ({o.count})
              </option>
            ))}
          </Select>
        </Field>
        <div className={styles.filterActions}>
          <Button type="submit" variant="secondary">
            Show dates
          </Button>
          {filtered && <Link href="/calendar">Clear filters</Link>}
        </div>
      </form>

      <section className={pub.section} aria-labelledby="upcoming-title">
        <div className={pub.sectionHead}>
          <h2 id="upcoming-title">
            {filtered
              ? `Upcoming: ${[filter.provider && providerLabel(filter.provider), filter.kind && kindLabel(filter.kind)].filter(Boolean).join(", ")}`
              : "Upcoming"}
          </h2>
          {nextDate && (
            <p className={pub.small}>
              Next: <Countdown date={nextDate} today={today} />
            </p>
          )}
        </div>
        {months.length > 1 && (
          <nav aria-label="Months">
            <ul className={styles.jump}>
              {months.map((m) => (
                <li key={m.key}>
                  <a href={`#m-${m.key}`}>{m.label}</a>
                </li>
              ))}
            </ul>
          </nav>
        )}
        {months.length === 0 ? (
          <EmptyState title="No upcoming dates match these filters" titleLevel={3} action={<Link href="/calendar">Show every date</Link>}>
            <p>Try another provider or kind, or look at what was switched off recently below.</p>
          </EmptyState>
        ) : (
          months.map((m) => (
            <section key={m.key} id={`m-${m.key}`} className={styles.month} aria-labelledby={`m-${m.key}-title`}>
              <div className={styles.monthHead}>
                <h3 id={`m-${m.key}-title`}>{m.label}</h3>
                <span className={styles.count}>
                  {m.events.length} {m.events.length === 1 ? "entry" : "entries"}
                </span>
              </div>
              <EventDayList {...eventDays(m.events, today)} level={4} />
            </section>
          ))
        )}
      </section>

      <section className={pub.section} aria-labelledby="recent-title">
        <h2 id="recent-title">Recently switched off</h2>
        <p className={pub.small}>The last {RECENT_DAYS} days. If your app still calls one of these, it is already failing.</p>
        {recent.length === 0 ? (
          <p>Nothing in the last {RECENT_DAYS} days{filtered ? " for these filters" : ""}.</p>
        ) : (
          <EventDayList {...eventDays(recent, today)} level={3} />
        )}
      </section>
    </div>
  );
}
