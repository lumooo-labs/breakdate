// Status labels. Tone is always backed by words and a small shape, never colour alone.
// Owner: web-scaffold.
import type { ReactNode } from "react";
import type { Severity } from "@breakdate/core";
import styles from "./Badge.module.css";

export type BadgeTone = "breaks" | "changes" | "info" | "safe" | "neutral" | "accent";

export interface BadgeProps {
  tone?: BadgeTone;
  children: ReactNode;
  /** Show the small shape before the label. Default true for severity tones. */
  mark?: boolean;
  className?: string;
  title?: string;
}

export function Badge({ tone = "neutral", children, mark, className, title }: BadgeProps) {
  const showMark = mark ?? (tone === "breaks" || tone === "changes" || tone === "info" || tone === "safe");
  return (
    <span className={[styles.badge, styles[tone], className].filter(Boolean).join(" ")} title={title}>
      {showMark && <span className={styles.mark} aria-hidden="true" />}
      {children}
    </span>
  );
}

const SEVERITY_LABEL: Record<Severity | "safe", string> = {
  breaks: "Breaks",
  changes: "Changes",
  info: "Info",
  safe: "Safe",
};

/** Badge for a @breakdate/core Severity, or "safe" when nothing was found. */
export function SeverityBadge({ severity, children }: { severity: Severity | "safe"; children?: ReactNode }) {
  return <Badge tone={severity}>{children ?? SEVERITY_LABEL[severity]}</Badge>;
}

/**
 * How sure a date is. Official: read on the vendor's own page. Tracker: from a community list,
 * which the rules say must read "reported, check vendor". Pass the source URL to link it: an
 * official date is then one quiet link, so the louder tag is left for dates to double-check.
 */
export function ConfidenceBadge({ confidence, sourceUrl }: { confidence: "official" | "tracker"; sourceUrl?: string }) {
  const official = confidence === "official";
  if (official && sourceUrl) {
    return (
      <span className={styles.confidence}>
        <a className={styles.source} href={sourceUrl} rel="noopener noreferrer" target="_blank">
          Official source<span className="visually-hidden"> (opens in a new tab)</span>
        </a>
      </span>
    );
  }
  const badge = (
    <Badge tone={official ? "neutral" : "changes"} mark={!official}>
      {official ? "Official" : "Reported, check vendor"}
    </Badge>
  );
  if (!sourceUrl) return badge;
  return (
    <span className={styles.confidence}>
      {badge}{" "}
      <a className={styles.source} href={sourceUrl} rel="noopener noreferrer" target="_blank">
        Source<span className="visually-hidden"> (opens in a new tab)</span>
      </a>
    </span>
  );
}
