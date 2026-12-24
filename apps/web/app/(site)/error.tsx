"use client";
// Error boundary for public pages: keeps the header and footer. Owner: web-scaffold.
import { useEffect } from "react";
import { Button } from "@/components/ui/Button";
import styles from "../not-found.module.css";

export default function SiteError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    const digest = error instanceof Error ? (error as Error & { digest?: string }).digest : undefined;
    console.error("[breakdate] page error", digest ?? "");
  }, [error]);
  return (
    <div className={`container-narrow ${styles.wrap}`}>
      <h1>This page failed to load</h1>
      <p role="alert">It may be a short outage. Try again in a moment.</p>
      <div className={styles.links}>
        <Button onClick={() => retry()}>Try again</Button>
      </div>
    </div>
  );
}
