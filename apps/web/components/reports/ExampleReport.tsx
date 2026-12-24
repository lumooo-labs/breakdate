// The public example client report: the real report component, filled from a real check of made-up
// apps (lib/reports/example.ts). Owner: web-billing-reports. Server component.
// The bar above the report is Breakdate's own (no-print). The report below it looks exactly like
// a customer's: Care with "Prepared with Breakdate", Agency white-label with no Breakdate mark.
import { formatDate } from "@breakdate/core";
import { DATA_AS_OF } from "@breakdate/data";
import { buildExampleReport, exampleBranding, type ExampleVariant } from "@/lib/reports/example";
import { PLANS, SITE } from "@/lib/site";
import { ClientReport } from "./ClientReport";
import styles from "./ExampleReport.module.css";

export const EXAMPLE_PATHS: Record<ExampleVariant, string> = { care: "/r/example", agency: "/r/example/white-label" };

export function ExampleReport({ variant, today }: { variant: ExampleVariant; today: string }) {
  const data = buildExampleReport(today);
  const look =
    variant === "care"
      ? `${PLANS.care.name} reports look like this: your business name at the top and a small "Prepared with ${SITE.name}" line at the end.`
      : `${PLANS.agency.name} reports are white-label. The logo, the name and the blue are the agency's own, and no ${SITE.name} mark appears anywhere.`;
  return (
    <main id="main">
      <div className={`no-print ${styles.bar}`}>
        <p className={styles.lead}>
          <strong>Example report for made-up client apps.</strong> The {data.projects.length} apps are small demo projects from{" "}
          {SITE.name}&apos;s own test files. The check is real: it ran on {formatDate(today)} against the shutdown list as of{" "}
          {formatDate(DATA_AS_OF)}.
        </p>
        <p>
          {look} In a real report, Fixes merged counts the fix pull requests you merged in the period. Nobody merged any for these demo
          apps, so it shows 0.
        </p>
        <nav className={styles.nav} aria-label="Example report versions">
          <a href={EXAMPLE_PATHS.care} aria-current={variant === "care" ? "page" : undefined}>
            {PLANS.care.name} version
          </a>
          <a href={EXAMPLE_PATHS.agency} aria-current={variant === "agency" ? "page" : undefined}>
            {PLANS.agency.name} version (white-label)
          </a>
          <a href="/pricing">See plans and prices</a>
        </nav>
      </div>
      <ClientReport data={data} branding={exampleBranding(variant)} />
    </main>
  );
}
