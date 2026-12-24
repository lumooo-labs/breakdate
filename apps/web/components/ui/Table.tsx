// Tables with ruled rows. Wide tables scroll sideways inside their own region on phones.
// Use native <thead>/<tbody>/<tr>; Th and Td add the numeric alignment. Owner: web-scaffold.
import type { ReactNode, TdHTMLAttributes, ThHTMLAttributes } from "react";
import styles from "./Table.module.css";

export interface TableProps {
  /** Describes the table for screen readers; shown above it unless hideCaption. */
  caption: string;
  hideCaption?: boolean;
  children: ReactNode;
  className?: string;
}

export function Table({ caption, hideCaption, children, className }: TableProps) {
  return (
    // The scroll region is focusable so keyboard users can scroll it.
    <div className={styles.wrap} role="region" aria-label={caption} tabIndex={0}>
      <table className={[styles.table, className].filter(Boolean).join(" ")}>
        <caption className={hideCaption ? "visually-hidden" : styles.caption}>{caption}</caption>
        {children}
      </table>
    </div>
  );
}

interface CellExtras {
  /** Right-aligned, tabular numbers. */
  numeric?: boolean;
  nowrap?: boolean;
}

export function Th({ numeric, nowrap, className, scope = "col", ...rest }: ThHTMLAttributes<HTMLTableCellElement> & CellExtras) {
  return <th scope={scope} className={[numeric && styles.num, nowrap && styles.nowrap, className].filter(Boolean).join(" ") || undefined} {...rest} />;
}

export function Td({ numeric, nowrap, className, ...rest }: TdHTMLAttributes<HTMLTableCellElement> & CellExtras) {
  return <td className={[numeric && styles.num, nowrap && styles.nowrap, className].filter(Boolean).join(" ") || undefined} {...rest} />;
}
