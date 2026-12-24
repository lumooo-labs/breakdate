// Questions as native disclosure widgets: keyboard and screen reader friendly, no JavaScript.
// Owner: web-public.
import Link from "next/link";
import type { FaqItem } from "@/lib/public/faq";
import styles from "./FaqList.module.css";

export function FaqList({ items, headingLevel = 3 }: { items: readonly FaqItem[]; headingLevel?: 2 | 3 }) {
  const H = `h${headingLevel}` as const;
  return (
    <div className={styles.list}>
      {items.map((f) => (
        <details key={f.id} id={f.id} className={styles.item}>
          <summary className={styles.summary}>
            <H className={styles.question}>{f.question}</H>
          </summary>
          <div className={styles.answer}>
            {f.answer.map((p, i) => (
              <p key={i}>{p}</p>
            ))}
            {f.link &&
              (f.link.href.startsWith("/") ? (
                <p>
                  <Link href={f.link.href}>{f.link.label}</Link>
                </p>
              ) : (
                <p>
                  <a href={f.link.href} rel="noopener">
                    {f.link.label}
                  </a>
                </p>
              ))}
          </div>
        </details>
      ))}
    </div>
  );
}
