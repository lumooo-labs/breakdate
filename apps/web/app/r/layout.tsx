// Layout for shared client reports (/r/*). Owner: web-billing-reports.
// No site chrome on purpose: a white-label report shows only the agency. The metadata here is the
// neutral default for every /r page, including "link does not work" and "paused": no Breakdate
// name, description or share image, not indexed, no referrer. Pages may set their own.
import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: { absolute: "Report" },
  description: null,
  applicationName: null,
  authors: null,
  creator: null,
  publisher: null,
  openGraph: null,
  twitter: null,
  referrer: "no-referrer",
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
};

export default function ReportLayout({ children }: { children: ReactNode }) {
  return children;
}
