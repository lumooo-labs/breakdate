// Code and commands. diff={true} colours unified-diff lines (from unifiedDiff in @breakdate/core),
// with the +/- characters kept so the meaning never rests on colour. Owner: web-scaffold.
import styles from "./CodeBlock.module.css";
import { CopyButton } from "./CopyButton";

export interface CodeBlockProps {
  code: string;
  /** File name or a short label shown above the code, e.g. "Terminal" or "src/chat.py". */
  label?: string;
  /** Show a copy button. Default true. */
  copy?: boolean;
  /** Colour unified diff lines. */
  diff?: boolean;
  /** Accessible name for the scrollable code region. */
  ariaLabel?: string;
  className?: string;
}

function diffClass(line: string): string | undefined {
  if (line.startsWith("+++") || line.startsWith("---")) return styles.hunk;
  if (line.startsWith("@@")) return styles.hunk;
  if (line.startsWith("+")) return styles.add;
  if (line.startsWith("-")) return styles.del;
  return undefined;
}

export function CodeBlock({ code, label, copy = true, diff = false, ariaLabel, className }: CodeBlockProps) {
  const body = diff
    ? code.split("\n").map((line, i) => (
        <span key={i} className={[styles.line, diffClass(line)].filter(Boolean).join(" ")}>
          {line || " "}
          {"\n"}
        </span>
      ))
    : code;
  const pre = (
    <pre className={styles.pre} tabIndex={0} aria-label={ariaLabel ?? label ?? "Code"}>
      <code>{body}</code>
    </pre>
  );
  return (
    <figure className={[styles.figure, !label && copy && styles.floating, className].filter(Boolean).join(" ")}>
      {label ? (
        <figcaption className={styles.bar}>
          <span className={styles.label}>{label}</span>
          {copy && <CopyButton text={code} />}
        </figcaption>
      ) : (
        copy && <CopyButton text={code} />
      )}
      {pre}
    </figure>
  );
}
