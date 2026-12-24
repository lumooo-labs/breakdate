// The loading screen of /check/owner/name while a check asks GitHub or scans. Owner: web-checker.
// The page puts it in a Suspense boundary only on that path, so a result from the database is sent
// alone (one h1, no loading text). The title here is not an h1: the streamed result brings its own. It used to be the segment's loading.tsx, which Next.js sends with
// every response, even one that takes 30 ms.
import styles from "./checker.module.css";

export function CheckLoading() {
  return (
    <div className={`container-narrow ${styles.loading}`} role="status" aria-live="polite">
      <p className={styles.eyebrow}>Public repo check</p>
      <p className={styles.loadingTitle}>Checking the repo</p>
      <div className={styles.progress} aria-hidden="true" />
      <p className="muted">
        Breakdate downloads the public code from GitHub, scans it in memory and lists every line that breaks. A repo checked earlier today shows
        at once. A large repo can take up to a minute.
      </p>
    </div>
  );
}
