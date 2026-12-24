// The sources behind a date, each with the day it was read. Owner: web-public.
import { formatDate } from "@breakdate/core";
import styles from "./public.module.css";

export interface SourceLike {
  url: string;
  title: string;
  checkedOn: string;
}

export function SourceList({ sources, className }: { sources: readonly SourceLike[]; className?: string }) {
  if (sources.length === 0) return null;
  return (
    <ul className={[styles.sources, className].filter(Boolean).join(" ")}>
      {sources.map((s) => (
        <li key={s.url}>
          <a href={s.url} rel="noopener">
            {s.title}
          </a>{" "}
          <span className={styles.checked}>
            (read <time dateTime={s.checkedOn}>{formatDate(s.checkedOn)}</time>)
          </span>
        </li>
      ))}
    </ul>
  );
}
