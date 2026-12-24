// /app/admin  The owner's funnel: daily counts for the last 30 days. Only for the numeric GitHub ids in
// ADMIN_GITHUB_IDS; everyone else gets a 404. Counts only, no personal data. Owner: web-dashboard.
import { formatDate } from "@breakdate/core";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import styles from "@/components/dashboard/dashboard.module.css";
import { Table, Td, Th } from "@/components/ui/Table";
import { isAdmin, requireUser } from "@/lib/auth";
import { FUNNEL_COLUMNS, getFunnel, getTotals, payingCustomers } from "@/lib/dashboard/admin";
import { utcDay } from "@/lib/metrics";

export const metadata: Metadata = { title: "Admin" };
export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const user = await requireUser({ returnTo: "/app/admin" });
  let admin = false;
  try {
    admin = isAdmin(user);
  } catch {
    admin = false;
  }
  if (!admin) notFound();

  const today = utcDay();
  const [funnel, totals, paying] = await Promise.all([getFunnel(today, 30), getTotals(), payingCustomers()]);

  return (
    <div className={`container ${styles.page}`}>
      <div className={styles.head}>
        <div>
          <p className={styles.kicker}>Admin</p>
          <h1>Funnel, last 30 days</h1>
          <p className={styles.lead}>Counts from Breakdate&apos;s own database, one row per UTC day. No tracking cookies, no third-party analytics, no personal data.</p>
        </div>
      </div>

      <section className={`${styles.summary} ${styles.summaryWide}`} aria-label="Totals right now">
        <dl className={styles.ledger}>
          <div>
            <dt>Paying customers</dt>
            <dd>{paying ?? "Not available"}</dd>
          </div>
          <div>
            <dt>Accounts</dt>
            <dd>{totals.users}</dd>
          </div>
          <div>
            <dt>Projects</dt>
            <dd>{totals.projects}</dd>
          </div>
          <div>
            <dt>Fix PRs open</dt>
            <dd>{totals.fixPrsOpen}</dd>
          </div>
          <div>
            <dt>Fix PRs merged</dt>
            <dd>{totals.fixPrsMerged}</dd>
          </div>
        </dl>
      </section>
      {paying === null && <p className="muted">Paying customers appear here once billing reports them.</p>}

      <Table caption="Daily counts, newest first">
        <thead>
          <tr>
            <Th>Day</Th>
            {FUNNEL_COLUMNS.map((c) => (
              <Th key={c.key} numeric>
                {c.label}
              </Th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Last 30 days</th>
            {FUNNEL_COLUMNS.map((c) => (
              <Td key={c.key} numeric>
                <strong>{funnel.totals[c.key]}</strong>
              </Td>
            ))}
          </tr>
          {funnel.rows.map((r) => (
            <tr key={r.day}>
              <th scope="row">
                <time dateTime={r.day}>{formatDate(r.day)}</time>
              </th>
              {FUNNEL_COLUMNS.map((c) => (
                <Td key={c.key} numeric>
                  {r.values[c.key] || <span className="muted">0</span>}
                </Td>
              ))}
            </tr>
          ))}
        </tbody>
      </Table>
    </div>
  );
}
