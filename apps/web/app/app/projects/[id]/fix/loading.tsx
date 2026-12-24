// Shown while the fix is prepared (the repo is downloaded and planned). Owner: web-dashboard.
import styles from "@/components/dashboard/dashboard.module.css";

export default function Loading() {
  return (
    <div className={`container ${styles.page}`} role="status" aria-live="polite">
      <div>
        <h1>Prepare fix</h1>
        <p className={styles.lead}>Downloading the repo and planning the changes. This takes a few seconds, up to a minute for a large repo.</p>
      </div>
    </div>
  );
}
