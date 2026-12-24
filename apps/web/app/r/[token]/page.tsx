// /r/[token]  A shared client report. Owner: web-billing-reports.
// No sign-in: the unguessable token is the key (only its SHA-256 hash is stored). Not indexed,
// no referrer sent to other sites, rate limited per IP (hashed, never stored raw). Outside the
// (site) group, so it carries no Breakdate header: white-label reports show only the agency.
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";
import { ClientReport } from "@/components/reports/ClientReport";
import { count } from "@/lib/metrics";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { resolveReportToken } from "@/lib/reports/links";
import { isReportTokenFormat } from "@/lib/reports/tokens";
import { loadReport, monthLinks, type LoadedReport } from "@/lib/reports/view";
import { todayUtc } from "@/components/ui/Countdown";
import styles from "./report-page.module.css";

export const dynamic = "force-dynamic";

type Params = Promise<{ token: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

type View =
  | { kind: "ok"; report: LoadedReport }
  | { kind: "not-found" }
  | { kind: "paused" }
  | { kind: "rate-limited"; minutes: number };

/** One lookup per request, shared by generateMetadata and the page. */
const getView = cache(async (token: string, month: string | null): Promise<View> => {
  if (!isReportTokenFormat(token)) return { kind: "not-found" };
  const rl = await rateLimit({ bucket: "report-view", ip: clientIp(await headers()), limit: 120, windowSeconds: 3600 });
  if (!rl.ok) return { kind: "rate-limited", minutes: Math.max(1, Math.ceil(rl.retryAfterSeconds / 60)) };
  const resolved = await resolveReportToken(token);
  if (!resolved) return { kind: "not-found" };
  const report = await loadReport({
    userId: resolved.link.userId,
    clientId: resolved.link.clientId,
    clientName: resolved.clientName,
    month,
    today: todayUtc(),
  });
  if (report.plan.clientReports === "none") return { kind: "paused" };
  await count("report_viewed");
  return { kind: "ok", report };
});

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;

// Nothing from the Breakdate site metadata leaks into a client's report.
const neutral: Metadata = {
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

export async function generateMetadata({ params, searchParams }: { params: Params; searchParams: SearchParams }): Promise<Metadata> {
  const { token } = await params;
  const view = await getView(token, one((await searchParams).month));
  if (view.kind !== "ok") return { ...neutral, title: { absolute: "Report" } };
  const { data, branding } = view.report;
  const who = data.clientName ? `AI model check for ${data.clientName}` : "AI model check";
  return { ...neutral, title: { absolute: branding.agencyName ? `${who} | ${branding.agencyName}` : who } };
}

export default async function SharedReportPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const { token } = await params;
  const view = await getView(token, one((await searchParams).month));
  if (view.kind === "not-found") notFound();
  if (view.kind !== "ok") {
    return (
      <main id="main" className={styles.notice}>
        <h1>{view.kind === "paused" ? "This report is paused" : "Too many views"}</h1>
        <p>
          {view.kind === "paused"
            ? "The person who shared it has paused their reports. Ask them for a new link."
            : `This network opened reports many times in the last hour. Please try again in ${view.minutes} ${view.minutes === 1 ? "minute" : "minutes"}.`}
        </p>
      </main>
    );
  }
  const { data, branding } = view.report;
  const base = `/r/${token}`;
  return (
    <main id="main">
      <ClientReport data={data} branding={branding} latestHref={base} months={monthLinks(data.today, (m) => `${base}?month=${m}`)} />
    </main>
  );
}
