// /models: every model ID with a page, upcoming first, grouped by date and provider.
// Owner: web-public; page weight: web-weight. Dynamic so "days left" and the upcoming/past split are
// right every day. Each ID links to its own page with the replacement, the fix and the sources, so the
// index stays small on a phone (one link per ID, one heading per date).
import type { Metadata } from "next";
import Link from "next/link";
import { formatDate } from "@breakdate/core";
import { todayUtc } from "@/components/ui/Countdown";
import { ModelDateGroups, type ModelRow } from "@/components/public/ModelDateGroups";
import pub from "@/components/public/public.module.css";
import { pageMetadata } from "@/lib/public/seo";
import { MODEL_PAGES_SINCE, modelPages, primaryEvent } from "@/lib/public/slugs";

export const dynamic = "force-dynamic";

export const metadata: Metadata = pageMetadata({
  title: "AI model shutdown dates",
  description:
    "Shutdown and retirement dates for OpenAI, Azure OpenAI, Anthropic, Google Gemini, Vertex AI, Mistral and Amazon Bedrock models, each with the replacement, the fix and the source.",
  path: "/models",
});

export default function ModelsIndex() {
  const today = todayUtc();
  const rows: ModelRow[] = [];
  for (const page of modelPages()) {
    const event = primaryEvent(page.events, today);
    if (event) rows.push({ page, event });
  }
  const upcoming = rows
    .filter((r) => r.event.date >= today)
    .sort((a, b) => a.event.date.localeCompare(b.event.date) || a.page.id.localeCompare(b.page.id));
  const past = rows
    .filter((r) => r.event.date < today)
    .sort((a, b) => b.event.date.localeCompare(a.event.date) || a.page.id.localeCompare(b.page.id));

  return (
    <div className={`container ${pub.page}`}>
      <div className={pub.intro}>
        <h1>AI model shutdown dates</h1>
        <p className={pub.lead}>
          {rows.length} model IDs with a shutdown date from {formatDate(MODEL_PAGES_SINCE)} on. Each page has the date, the replacement,
          what breaks, the fix and the source.
        </p>
        <p className={pub.small}>
          Dates are from the vendor&apos;s own page unless marked &quot;Reported, check vendor&quot;, which means a community list. Each
          model page links its sources. Looking for a service or API feature instead? See the <Link href="/calendar">full calendar</Link>.
        </p>
      </div>

      <section className={pub.section} aria-labelledby="upcoming">
        <h2 id="upcoming">Coming up</h2>
        <p className={pub.small}>
          {upcoming.length} model IDs, soonest first, by shutdown date and provider.
        </p>
        <ModelDateGroups rows={upcoming} today={today} showDays />
      </section>

      {past.length > 0 && (
        <section className={pub.section} aria-labelledby="past">
          <h2 id="past">Already shut down</h2>
          <p className={pub.small}>{past.length} model IDs, most recent first.</p>
          <ModelDateGroups rows={past} today={today} showDays={false} />
        </section>
      )}
    </div>
  );
}
