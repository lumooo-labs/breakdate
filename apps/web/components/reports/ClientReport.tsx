// The client report: printable, plain English, for a non-technical reader. Owner: web-billing-reports.
// Used by /r/[token] (the shared link) and /app/reports/preview. Server component.
// White-label reports never name Breakdate; Care reports end with "Prepared with Breakdate".
// Every date comes from @breakdate/data with its source link and confidence label.
import { formatDate } from "@breakdate/core";
import type { CSSProperties } from "react";
import { ConfidenceBadge } from "@/components/ui/Badge";
import { Countdown } from "@/components/ui/Countdown";
import { DayStrip, DayStripScale } from "@/components/ui/DayStrip";
import { Table, Td, Th } from "@/components/ui/Table";
import type { ReportBranding } from "@/lib/reports/branding";
import type { ReportData, ReportProject } from "@/lib/reports/data";
import { periodRangeText } from "@/lib/reports/period";
import { headline } from "@/lib/reports/summary";
import { SITE, siteUrl } from "@/lib/site";
import { PrintButton } from "./PrintButton";
import styles from "./ClientReport.module.css";

export interface ClientReportProps {
  data: ReportData;
  branding: ReportBranding;
  /** Month links ("YYYY-MM") to offer under the period, newest first. */
  months?: { month: string; label: string; href: string }[];
  /** Link back to the last-30-days view. */
  latestHref?: string;
  /**
   * Marks the report as a preview the reader cannot send yet (plans without client reports). The
   * text shows at the top and across every printed page, and the Print button is left out.
   */
  previewNotice?: string;
}

const EMPTY = { "not-checked": "Not checked yet", clear: "Nothing found", "at-risk": "Nothing stops working. Some settings change" } as const;

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** One app on the planner: its name, the day it breaks, and how much code that is. */
function AppRow({ p, data }: { p: ReportProject; data: ReportData }) {
  const reported = data.risks.some((r) => r.confidence === "tracker" && r.date === p.earliestDate && r.apps.includes(p.repoFullName));
  return (
    <li className={styles.app}>
      <div>
        <h3 className={styles.appName}>{p.repoFullName.split("/").pop()}</h3>
        <p className={styles.small}>
          {p.lastCheckedOn ? (
            <>
              Checked <time dateTime={p.lastCheckedOn}>{formatDate(p.lastCheckedOn)}</time>
            </>
          ) : (
            "Not checked"
          )}
        </p>
      </div>
      <div>
        <DayStrip today={data.today} date={p.earliestDate} empty={EMPTY[p.status]} />
        {p.lines > 0 && (
          <p className={styles.small}>
            {plural(p.lines, "line", "lines")} of code to change.{reported && " Date reported, check vendor."}
          </p>
        )}
      </div>
    </li>
  );
}

export function ClientReport({ data, branding, months = [], latestHref, previewNotice }: ClientReportProps) {
  const style = branding.accentColor
    ? ({ "--report-accent": branding.accentColor, "--report-on-accent": branding.onAccentColor ?? "#ffffff" } as CSSProperties)
    : undefined;
  const title = data.clientName ? `AI model check for ${data.clientName}` : "AI model check";

  return (
    <article className={`${styles.report} ${branding.accentColor ? styles.accented : ""}`} style={style} aria-labelledby="report-title">
      {previewNotice && (
        <>
          {/* Both are printed on purpose (no "no-print"): a preview must not pass as a finished report. */}
          <p className={styles.previewNotice} role="note">
            {previewNotice}
          </p>
          <div className={styles.watermark} aria-hidden="true">
            <span>{previewNotice}</span>
          </div>
        </>
      )}
      <header className={styles.header}>
        <div className={styles.brand}>
          {branding.logoUrl && (
            // An agency logo from any https host. Plain <img>: the server never fetches it.
            <img className={styles.logo} src={branding.logoUrl} alt={branding.agencyName ? `${branding.agencyName} logo` : "Logo"} referrerPolicy="no-referrer" />
          )}
          {branding.agencyName && (
            <p className={styles.agency}>{branding.whiteLabel ? branding.agencyName : `Prepared by ${branding.agencyName}`}</p>
          )}
        </div>
        <p className={styles.made}>
          <time dateTime={data.today}>{formatDate(data.today)}</time>
        </p>
      </header>

      {(months.length > 0 || latestHref) && (
        <nav className={`${styles.months} no-print`} aria-label="Report period">
          {latestHref && (
            <a href={latestHref} aria-current={data.period.month === null ? "page" : undefined}>
              Last 30 days
            </a>
          )}
          {months.map((m) => (
            <a key={m.month} href={m.href} aria-current={data.period.month === m.month ? "page" : undefined}>
              {m.label}
            </a>
          ))}
          {!previewNotice && <PrintButton />}
        </nav>
      )}

      <div className={styles.answer}>
        <h1 id="report-title" className={styles.title}>
          {title}
        </h1>
        <p className={styles.headline}>{headline(data)}</p>
        <div className={styles.summary}>
          <p>{data.summary.join(" ")}</p>
        </div>
      </div>

      <section className={styles.section} aria-labelledby="apps">
        <h2 id="apps">When each app breaks</h2>
        {data.projects.length === 0 ? (
          <p className={styles.muted}>There are no apps in this report yet.</p>
        ) : (
          <div className={styles.board}>
            <div className={styles.scale}>
              <DayStripScale today={data.today} />
            </div>
            <ul className={styles.apps}>
              {data.projects.map((p) => (
                <AppRow key={p.id} p={p} data={data} />
              ))}
            </ul>
          </div>
        )}
      </section>

      <section className={styles.section} aria-labelledby="risks">
        <h2 id="risks">What has to change, by date</h2>
        {data.risks.length === 0 ? (
          <p className={styles.muted}>
            {data.projects.some((p) => p.status !== "not-checked")
              ? "No app uses an AI model or service with a shutdown or change date on our list."
              : "Nothing to show until the apps are checked."}
          </p>
        ) : (
          <Table caption="What has to change, by date" hideCaption>
            <thead>
              <tr>
                <Th>Date</Th>
                <Th>What happens</Th>
                <Th>Move to</Th>
              </tr>
            </thead>
            <tbody>
              {data.risks.map((r) => (
                <tr key={r.eventId}>
                  <Td nowrap>
                    <Countdown date={r.date} today={data.today} />
                  </Td>
                  <Td>
                    <span className={styles.what}>{r.title}</span>
                    <span className={styles.where}>
                      {plural(r.lines, "line", "lines")} in {r.apps.map((a) => a.split("/").pop()).join(", ")}
                    </span>
                    <span className={styles.source}>
                      {r.severity === "changes" && <span>Settings change, nothing stops.</span>}
                      <ConfidenceBadge confidence={r.confidence} sourceUrl={r.sourceUrl ?? undefined} />
                    </span>
                  </Td>
                  <Td>{r.replacement ? <code className={styles.model}>{r.replacement}</code> : <span className={styles.muted}>See source</span>}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </section>

      <footer className={styles.footer}>
        <p>
          Period: {data.period.label}, {periodRangeText(data.period)}. Checks run: {data.scansRun}. Fixes merged: {data.fixesMerged ?? "Not tracked"}.
        </p>
        <p>
          Dates come from each vendor&apos;s own announcement, linked beside each one. Dates marked &quot;Reported, check vendor&quot; come from a
          community list and are not confirmed by the vendor. Shutdown list as of {formatDate(data.dataAsOf)}.
        </p>
        <p>A line that needs a change is one place in the code that names a model or setting that stops working or changes on that date.</p>
        {branding.preparedWithBreakdate && (
          <p className={styles.madeWith}>
            Prepared with <a href={siteUrl()}>{SITE.name}</a>
          </p>
        )}
      </footer>
    </article>
  );
}
