// /app/reports  Client report settings, private share links, previews. Owner: web-billing-reports.
// Care: Breakdate-branded reports with the agency's name. Agency: white-label (logo, colour, no
// Breakdate mark). The plan is checked on the server in every action, not only here.
import { formatDate } from "@breakdate/core";
import { asc, eq } from "drizzle-orm";
import type { Metadata } from "next";
import styles from "@/components/billing/billing.module.css";
import { CreateLinkForm } from "@/components/reports/CreateLinkForm";
import { ReportSettingsForm } from "@/components/reports/ReportSettingsForm";
import { Badge } from "@/components/ui/Badge";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Table, Td, Th } from "@/components/ui/Table";
import { requireUser } from "@/lib/auth";
import { getPlan } from "@/lib/billing/limits";
import { getDb } from "@/lib/db";
import { clients } from "@/lib/db/schema";
import { listReportLinks } from "@/lib/reports/links";
import { getReportSettings } from "@/lib/reports/settings";
import { PLANS } from "@/lib/site";
import { createLinkAction, revokeLinkAction, saveSettingsAction } from "./actions";

export const metadata: Metadata = { title: "Client reports", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const day = (d: Date) => formatDate(d.toISOString().slice(0, 10));

export default async function ReportsPage() {
  const user = await requireUser({ returnTo: "/app/reports" });
  const [plan, settings, links, clientRows] = await Promise.all([
    getPlan(user.id),
    getReportSettings(user.id),
    listReportLinks(user.id),
    getDb().select({ id: clients.id, name: clients.name }).from(clients).where(eq(clients.userId, user.id)).orderBy(asc(clients.name)),
  ]);
  const enabled = plan.clientReports !== "none";
  const whiteLabel = plan.clientReports === "white-label";
  const openLinks = links.filter((l) => !l.revokedAt);

  return (
    <div className={`container ${styles.page}`}>
      <div className={styles.head}>
        <h1>Client reports</h1>
        <p className={styles.lead}>
          A page you can send a client each month: what was checked, what breaks and when, and what was fixed. Written for people who do not
          read code. Share it with a private link, or print it to PDF.
        </p>
      </div>

      {!enabled ? (
        <EmptyState
          title={`Client reports come with ${PLANS.care.name} and ${PLANS.agency.name}`}
          action={<ButtonLink href="/app/billing">See plans</ButtonLink>}
        >
          <p>
            {PLANS.care.name} reports carry your business name and a small &quot;Prepared with Breakdate&quot; line. {PLANS.agency.name} reports
            are white-label: your name, logo and colour, and no Breakdate mark.
          </p>
          {openLinks.length > 0 && <p>Your {openLinks.length === 1 ? "link is" : `${openLinks.length} links are`} paused until you pick a plan again.</p>}
        </EmptyState>
      ) : (
        <>
          <section className={styles.section} aria-labelledby="look">
            <h2 id="look">How reports look</h2>
            <Card>
              {!whiteLabel && (
                <p className={`${styles.small} ${styles.note}`}>
                  {PLANS.care.name} reports end with &quot;Prepared with Breakdate&quot;. Your logo, your colour and no Breakdate mark come with{" "}
                  {PLANS.agency.name}.
                </p>
              )}
              <ReportSettingsForm
                action={saveSettingsAction}
                whiteLabel={whiteLabel}
                initial={{ agencyName: settings?.agencyName ?? null, logoUrl: settings?.logoUrl ?? null, accentColor: settings?.accentColor ?? null }}
              />
            </Card>
          </section>

          <section className={styles.section} aria-labelledby="share">
            <h2 id="share">Share a report</h2>
            <Card>
              <CreateLinkForm action={createLinkAction} clients={clientRows} />
              <div className={`${styles.actions} ${styles.manage}`}>
                <span className={styles.small}>See it first:</span>
                {clientRows.map((c) => (
                  <ButtonLink key={c.id} href={`/app/reports/preview?client=${c.id}`} variant="ghost" size="sm">
                    {c.name}
                  </ButtonLink>
                ))}
                <ButtonLink href="/app/reports/preview?client=all" variant="ghost" size="sm">
                  All projects
                </ButtonLink>
              </div>
              {clientRows.length === 0 && (
                <p className={`${styles.small} ${styles.manage}`}>
                  To make a report per client, group your projects by client on the Projects page.
                </p>
              )}
            </Card>
          </section>
        </>
      )}

      {links.length > 0 && (
        <section className={styles.section} aria-labelledby="links">
          <h2 id="links">Your links</h2>
          <Table caption="Report links you have made">
            <thead>
              <tr>
                <Th>Report for</Th>
                <Th>Made</Th>
                <Th>Status</Th>
                <Th>
                  <span className="visually-hidden">Action</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {links.map((l) => (
                <tr key={l.id}>
                  <Td>{l.clientId ? (l.clientName ?? "A client") : "All projects"}</Td>
                  <Td nowrap>{day(l.createdAt)}</Td>
                  <Td>
                    {l.revokedAt ? (
                      <Badge tone="neutral">Off since {day(l.revokedAt)}</Badge>
                    ) : enabled ? (
                      <Badge tone="safe">On</Badge>
                    ) : (
                      <Badge tone="changes">Paused</Badge>
                    )}
                  </Td>
                  <Td>
                    {!l.revokedAt && (
                      <form action={revokeLinkAction}>
                        <input type="hidden" name="linkId" value={l.id} />
                        <Button type="submit" variant="ghost" size="sm" aria-label={`Turn off the link for ${l.clientName ?? "all projects"}`}>
                          Turn off
                        </Button>
                      </form>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
          <p className={styles.small}>Turning a link off is permanent. Anyone who opens it then sees that it does not work. Make a new link to share again.</p>
        </section>
      )}
    </div>
  );
}
