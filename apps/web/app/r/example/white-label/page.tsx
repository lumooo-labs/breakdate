// /r/example/white-label  Public example of an Agency (white-label) client report, from a real
// check of made-up apps. Owner: web-billing-reports. See components/reports/ExampleReport.tsx.
import type { Metadata } from "next";
import { EXAMPLE_PATHS, ExampleReport } from "@/components/reports/ExampleReport";
import { todayUtc } from "@/components/ui/Countdown";
import { PLANS, SITE } from "@/lib/site";

// Days left are counted from today, and the check runs with today's date.
export const dynamic = "force-dynamic";

const title = `Example white-label report for made-up client apps | ${SITE.name}`;
const description = `The monthly report an agency sends a client on the ${PLANS.agency.name} plan, with its own name and colour and no ${SITE.name} mark. Made from a real check of demo apps.`;

export const metadata: Metadata = {
  title: { absolute: title },
  description,
  applicationName: SITE.name,
  alternates: { canonical: EXAMPLE_PATHS.agency },
  openGraph: { type: "website", siteName: SITE.name, title, description, url: EXAMPLE_PATHS.agency },
  referrer: "strict-origin-when-cross-origin",
  robots: { index: true, follow: true },
};

export default function ExampleAgencyReportPage() {
  return <ExampleReport variant="agency" today={todayUtc()} />;
}
