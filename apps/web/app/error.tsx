"use client";
// Error boundary for anything outside the site group (for example /app and /r). Owner: web-scaffold.
// Shows no error details: in production Next sends only a digest, which matches the server log.
import { useEffect } from "react";
import { Button, ButtonLink } from "@/components/ui/Button";
import styles from "./not-found.module.css";

export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    const digest = error instanceof Error ? (error as Error & { digest?: string }).digest : undefined;
    console.error("[breakdate] page error", digest ?? "");
  }, [error]);
  return (
    <main id="main" className={`container-narrow ${styles.wrap}`}>
      <h1>This page failed to load</h1>
      <p role="alert">Something went wrong on our side. Try again in a moment.</p>
      <div className={styles.links}>
        <Button onClick={() => retry()}>Try again</Button>
        <ButtonLink href="/" variant="secondary">
          Home page
        </ButtonLink>
      </div>
    </main>
  );
}
