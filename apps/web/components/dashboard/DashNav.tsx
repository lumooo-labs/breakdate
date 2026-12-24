"use client";
// Dashboard section links, with aria-current on the one in view. Owner: web-dashboard.
import Link from "next/link";
import { usePathname } from "next/navigation";
import styles from "./DashboardShell.module.css";

export interface DashLink {
  href: string;
  label: string;
  /** Extra path prefixes that count as this section, e.g. "/app/projects/" for "/app". */
  also?: string[];
}

export function DashNav({ links }: { links: DashLink[] }) {
  const pathname = usePathname() ?? "/app";
  const isCurrent = (l: DashLink) => {
    if (pathname === l.href) return true;
    if (l.href !== "/app" && pathname.startsWith(`${l.href}/`)) return true;
    return (l.also ?? []).some((p) => pathname.startsWith(p) && !links.some((o) => o !== l && (pathname === o.href || pathname.startsWith(`${o.href}/`))));
  };
  return (
    <nav className={styles.nav} aria-label="Dashboard">
      <ul className={styles.list}>
        {links.map((l) => (
          <li key={l.href}>
            <Link href={l.href} className={styles.link} aria-current={isCurrent(l) ? "page" : undefined}>
              {l.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
