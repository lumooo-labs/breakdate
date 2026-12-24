// sitemap.xml. Owner: web-public. Public pages (alerts sign-up included), every model page, every error page and
// the /calendar/[id] page of every event that is upcoming or past by at most 60 days, counted from the dataset date.
// lastModified is the dataset date for data-driven pages, so it changes only when the data does.
import type { MetadataRoute } from "next";
import { DATA_AS_OF, events } from "@breakdate/data";
import { ERROR_PAGES } from "@/lib/public/errors";
import { recentlyPast, upcomingEvents } from "@/lib/public/events";
import { modelPages } from "@/lib/public/slugs";
import { absoluteUrl } from "@/lib/site";

export default function sitemap(): MetadataRoute.Sitemap {
  const dataDate = new Date(`${DATA_AS_OF}T00:00:00Z`);
  const page = (path: string, changeFrequency: "daily" | "weekly" | "monthly", priority: number) => ({
    url: absoluteUrl(path),
    lastModified: dataDate,
    changeFrequency,
    priority,
  });
  return [
    page("/", "daily", 1),
    page("/check", "weekly", 0.8),
    page("/alerts", "weekly", 0.6),
    page("/calendar", "daily", 0.9),
    page("/models", "daily", 0.8),
    page("/pricing", "monthly", 0.7),
    page("/for-freelancers", "monthly", 0.6),
    page("/r/example", "monthly", 0.4),
    page("/r/example/white-label", "monthly", 0.3),
    page("/licence-keys", "weekly", 0.5),
    page("/faq", "monthly", 0.5),
    page("/errors", "monthly", 0.5),
    ...ERROR_PAGES.map((p) => page(`/errors/${p.slug}`, "monthly", 0.6)),
    ...modelPages().map((p) => page(`/models/${p.slug}`, "weekly", 0.6)),
    ...[...upcomingEvents(events, DATA_AS_OF), ...recentlyPast(events, DATA_AS_OF)].map((e) => page(`/calendar/${e.id}`, "weekly", 0.5)),
    page("/privacy", "monthly", 0.2),
    page("/terms", "monthly", 0.2),
  ];
}
