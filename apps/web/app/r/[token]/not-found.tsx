// Shown for an unknown, mistyped or turned-off report link. Owner: web-billing-reports.
// Neutral on purpose: no Breakdate header, so a white-label agency's client sees no other brand.
import styles from "./report-page.module.css";

export default function ReportNotFound() {
  return (
    <main id="main" className={styles.notice}>
      <h1>This link does not work</h1>
      <p>It may have been mistyped or turned off. Ask the person who sent it for a new link.</p>
    </main>
  );
}
