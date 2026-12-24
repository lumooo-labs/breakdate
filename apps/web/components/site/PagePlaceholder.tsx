// Temporary body for pages another area is building. Owner: web-scaffold.
// The area that owns the route replaces the whole page file; nothing should import this for long.
import type { ReactNode } from "react";
import styles from "./PagePlaceholder.module.css";

export function PagePlaceholder({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className={`container-narrow ${styles.wrap}`}>
      <h1>{title}</h1>
      {children ?? <p className="muted">This page is not ready yet. The open source tools work today: run npx breakdate check in your project.</p>}
    </div>
  );
}
