// Inline notes and inline errors. Errors in forms and pages render with tone="danger" and
// role="alert"; there are no toasts for errors. Owner: web-scaffold.
import type { ReactNode } from "react";
import styles from "./Callout.module.css";

export type CalloutTone = "info" | "warning" | "danger" | "success";

export interface CalloutProps {
  tone?: CalloutTone;
  title?: ReactNode;
  children?: ReactNode;
  /** "alert" for errors that appear after an action, "status" for results. Default none. */
  role?: "alert" | "status" | "note";
  className?: string;
  id?: string;
}

export function Callout({ tone = "info", title, children, role, className, id }: CalloutProps) {
  return (
    <div id={id} role={role} className={[styles.callout, styles[tone], className].filter(Boolean).join(" ")}>
      {title && <p className={styles.title}>{title}</p>}
      {children && <div className={styles.body}>{children}</div>}
    </div>
  );
}
