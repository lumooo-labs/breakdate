// /errors/model-not-found: the honest page for people pasting OpenAI's model_not_found error.
// Owner: web-public; the paid box after the guide is web-offers-legal's. Content and sources:
// lib/public/errors.ts. Rendered per request so the date lists move with the UTC day. The guide
// reads only bundled data; the paid box reads founding seats (only with the founding coupon set up)
// inside a Suspense boundary, so the page streams at once.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { todayUtc } from "@/components/ui/Countdown";
import { ErrorGuide } from "@/components/public/ErrorGuide";
import { LivePrivateRepoBox, PrivateRepoBox } from "@/components/public/PrivateRepoBox";
import boxStyles from "@/components/public/PrivateRepoBox.module.css";
import { errorDateSummary, errorDateSummaryText, errorPageDates } from "@/lib/public/error-dates";
import { getErrorPage } from "@/lib/public/errors";
import { pageMetadata } from "@/lib/public/seo";

export const dynamic = "force-dynamic";

const SLUG = "model-not-found";

export function generateMetadata(): Metadata {
  const page = getErrorPage(SLUG);
  if (!page) return {};
  return pageMetadata({ title: page.title, description: page.description, path: `/errors/${SLUG}` });
}

export default function ModelNotFoundPage() {
  const page = getErrorPage(SLUG);
  if (!page) notFound();
  const today = todayUtc();
  const { upcoming, recent } = errorPageDates(page, today);
  const summary = errorDateSummary(page, today);
  // The paid box goes after the whole guide, so it never sits above a free step or the free check.
  // ErrorGuide's own Fix-now block is switched off here so the offer shows once.
  const fixable = Boolean(page.fixNow);
  return (
    <>
      <ErrorGuide
        page={{ ...page, fixNow: false }}
        upcoming={upcoming}
        recent={recent}
        summary={summary ? errorDateSummaryText(summary) : undefined}
      />
      <div className={`container ${boxStyles.trailing}`}>
        <Suspense fallback={<PrivateRepoBox id="private-repo" fixable={fixable} foundingLeft={null} />}>
          <LivePrivateRepoBox id="private-repo" fixable={fixable} />
        </Suspense>
      </div>
    </>
  );
}
