// /app/reports/preview?client=<id>|all[&month=YYYY-MM]  The owner's view of a client report,
// exactly as the shared link shows it. Owner: web-billing-reports.
import { and, eq } from "drizzle-orm";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ClientReport } from "@/components/reports/ClientReport";
import { ButtonLink } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { todayUtc } from "@/components/ui/Countdown";
import styles from "@/components/billing/billing.module.css";
import { requireUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { clients } from "@/lib/db/schema";
import { loadReport, monthLinks, PREVIEW_ONLY_NOTICE } from "@/lib/reports/view";

export const metadata: Metadata = { title: "Report preview", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function ReportPreviewPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const clientParam = one(params.client) ?? "all";
  const month = one(params.month);
  const user = await requireUser({ returnTo: `/app/reports/preview?client=${encodeURIComponent(clientParam)}` });

  let clientId: string | null = null;
  let clientName: string | null = null;
  if (clientParam !== "all") {
    if (!UUID.test(clientParam)) notFound();
    const [c] = await getDb()
      .select({ id: clients.id, name: clients.name })
      .from(clients)
      .where(and(eq(clients.id, clientParam), eq(clients.userId, user.id)))
      .limit(1);
    if (!c) notFound();
    clientId = c.id;
    clientName = c.name;
  }

  const today = todayUtc();
  const { plan, data, branding } = await loadReport({ userId: user.id, clientId, clientName, month, today });
  const base = `/app/reports/preview?client=${encodeURIComponent(clientParam)}`;

  return (
    <div>
      <div className={`container no-print ${styles.messages} ${styles.previewBar}`}>
        {plan.clientReports === "none" ? (
          <Callout tone="warning" title="Preview only">
            Client reports come with Care and Agency. Your shared links stay paused until then.
          </Callout>
        ) : (
          <Callout tone="info" title="Preview">
            This is what your client sees at a shared link, without the dashboard bar above.
          </Callout>
        )}
        <div className={styles.actions}>
          <ButtonLink href="/app/reports" variant="ghost" size="sm">
            Back to client reports
          </ButtonLink>
        </div>
      </div>
      <ClientReport
        data={data}
        branding={branding}
        latestHref={base}
        months={monthLinks(today, (m) => `${base}&month=${m}`)}
        previewNotice={plan.clientReports === "none" ? PREVIEW_ONLY_NOTICE : undefined}
      />
    </div>
  );
}
