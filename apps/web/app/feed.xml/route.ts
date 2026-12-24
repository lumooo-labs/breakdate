// /feed.xml: RSS 2.0 of upcoming break dates. Owner: web-public.
// Runs per request (route handlers are not cached by default) so "upcoming" is measured from today;
// the CDN may keep a copy for an hour.
import { DATA_AS_OF, events } from "@breakdate/data";
import { utcToday } from "@/lib/public/dates";
import { upcomingEvents } from "@/lib/public/events";
import { buildRss } from "@/lib/public/feed";
import { siteUrl } from "@/lib/site";

export function GET(): Response {
  const xml = buildRss(upcomingEvents(events, utcToday()), { siteUrl: siteUrl(), dataAsOf: DATA_AS_OF });
  return new Response(xml, {
    headers: {
      "Content-Type": "application/rss+xml; charset=utf-8",
      "Cache-Control": "public, max-age=3600, s-maxage=3600",
    },
  });
}
