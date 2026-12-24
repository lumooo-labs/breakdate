// /calendar.ics: every upcoming break date, plus the last 30 days, as an iCalendar feed that
// calendar apps can subscribe to. Owner: web-public. Runs per request; the CDN may keep it an hour.
import { DATA_AS_OF, events } from "@breakdate/data";
import { addDays, utcToday } from "@/lib/public/dates";
import { buildIcs } from "@/lib/public/ics";
import { siteUrl } from "@/lib/site";

/** Keep recent dates for a while so they do not vanish from calendars the day after. */
const KEEP_PAST_DAYS = 30;

export function GET(): Response {
  const from = addDays(utcToday(), -KEEP_PAST_DAYS);
  const list = events.filter((e) => e.date >= from);
  const ics = buildIcs(list, { siteUrl: siteUrl(), stamp: new Date(`${DATA_AS_OF}T00:00:00Z`), dataAsOf: DATA_AS_OF });
  return new Response(ics, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="breakdate.ics"',
      "Cache-Control": "public, max-age=3600, s-maxage=3600",
    },
  });
}
