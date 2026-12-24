// A bordered panel. No shadow: the design separates with rules. Owner: web-scaffold.
import type { HTMLAttributes, ReactNode } from "react";
import styles from "./Card.module.css";

export interface CardProps extends Omit<HTMLAttributes<HTMLElement>, "title"> {
  title?: ReactNode;
  /** Heading level for the title. Default 2. */
  titleLevel?: 2 | 3 | 4;
  description?: ReactNode;
  /** Shown at the top right of the header, e.g. a small button. */
  actions?: ReactNode;
  footer?: ReactNode;
  tone?: "plain" | "sunken";
  compact?: boolean;
  /** "section" when it has a title (default), else "div". */
  as?: "section" | "div" | "article";
}

export function Card({ title, titleLevel = 2, description, actions, footer, tone = "plain", compact, as, className, children, ...rest }: CardProps) {
  const Tag = as ?? (title ? "section" : "div");
  const H = `h${titleLevel}` as const;
  const cls = [styles.card, tone === "sunken" && styles.sunken, compact && styles.compact, className].filter(Boolean).join(" ");
  return (
    <Tag className={cls} {...rest}>
      {(title || actions) && (
        <div className={styles.header}>
          <div>
            {title && <H className={styles.title}>{title}</H>}
            {description && <p className={styles.description}>{description}</p>}
          </div>
          {actions}
        </div>
      )}
      {children}
      {footer && <div className={styles.footer}>{footer}</div>}
    </Tag>
  );
}
