// Empty lists say what to do next, not "No data". Owner: web-scaffold.
import type { ReactNode } from "react";
import styles from "./EmptyState.module.css";

export interface EmptyStateProps {
  title: ReactNode;
  children?: ReactNode;
  /** Usually one ButtonLink. */
  action?: ReactNode;
  titleLevel?: 2 | 3;
  className?: string;
}

export function EmptyState({ title, children, action, titleLevel = 2, className }: EmptyStateProps) {
  const H = `h${titleLevel}` as const;
  return (
    <div className={[styles.empty, className].filter(Boolean).join(" ")}>
      <H className={styles.title}>{title}</H>
      {children && <div className={styles.body}>{children}</div>}
      {action && <div className={styles.action}>{action}</div>}
    </div>
  );
}
