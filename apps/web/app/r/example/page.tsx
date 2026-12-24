// /r/example  Public example of a Care client report, from a real check of made-up apps.
// Owner: web-billing-reports. Indexable (unlike shared reports). See components/reports/ExampleReport.tsx.
import type { Metadata } from "next";
import { EXAMPLE_PATHS, ExampleReport } from "@/components/reports/ExampleReport";
import { todayUtc } from "@/components/ui/Countdown";
import { PLANS, SITE } from "@/lib/site";

// Days left are counted from today, and the check runs with today's date.
export const dynamic = "force-dynamic";

const title = `Example report for made-up client apps | ${SITE.name}`;
const description = `The monthly report a freelancer sends a client on the ${PLANS.care.name} plan: which AI models the apps use, the date each one stops working, and what to move to. Made from a real check of demo apps.`;

export const metadata: Metadata = {
  title: { absolute: title },
  description,
  applicationName: SITE.name,
  alternates: { canonical: EXAMPLE_PATHS.care },
  openGraph: { type: "website", siteName: SITE.name, title, description, url: EXAMPLE_PATHS.care },
  referrer: "strict-origin-when-cross-origin",
  robots: { index: true, follow: true },
};

export default function ExampleCareReportPage() {
  return <ExampleReport variant="care" today={todayUtc()} />;
}
