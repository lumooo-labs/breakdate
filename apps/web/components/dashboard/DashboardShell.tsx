// Dashboard chrome: skip link, a slim header with the dashboard sections and the account, the
// page, and one line of links. Owner: web-dashboard.
import { formatDate } from "@breakdate/core";
import { DATA_AS_OF } from "@breakdate/data";
import Link from "next/link";
import type { ReactNode } from "react";
import { Logo } from "@/components/site/Logo";
import type { User } from "@/lib/db/schema";
import { SITE } from "@/lib/site";
import { DashNav, type DashLink } from "./DashNav";
import styles from "./DashboardShell.module.css";

export function DashboardShell({ user, admin, children }: { user: User | null; admin: boolean; children: ReactNode }) {
  const links: DashLink[] = [
    { href: "/app", label: "Projects", also: ["/app/projects/"] },
    { href: "/app/projects/new", label: "Add project" },
    { href: "/app/reports", label: "Client reports" },
    { href: "/app/billing", label: "Billing" },
    ...(admin ? [{ href: "/app/admin", label: "Admin" }] : []),
  ];
  return (
    <>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <header className="on-ink no-print">
        <div className={`container ${styles.inner}`}>
          <Link href="/app" className={styles.logo}>
            <Logo />
            <span className="visually-hidden"> dashboard</span>
          </Link>
          {user && <DashNav links={links} />}
          <div className={styles.account}>
            {user ? (
              <>
                <span className={styles.login} title="Signed in with GitHub">
                  {user.login}
                </span>
                <form method="post" action="/api/auth/logout">
                  <button type="submit" className={styles.signout}>
                    Sign out
                  </button>
                </form>
              </>
            ) : (
              <Link href="/signin?returnTo=%2Fapp" className={styles.signout}>
                Sign in
              </Link>
            )}
          </div>
        </div>
      </header>
      <main id="main" tabIndex={-1} className={styles.main}>
        {children}
      </main>
      <footer className={`${styles.foot} no-print`}>
        <div className={`container ${styles.footInner}`}>
          <p>Shutdown dates as of {formatDate(DATA_AS_OF)}.</p>
          <a href="/calendar">All dates</a>
          <a href={SITE.issuesUrl} rel="noopener">
            Help
          </a>
          <a href={SITE.repoUrl} rel="noopener">
            Source code
          </a>
          <Link href="/privacy">Privacy</Link>
          <Link href="/terms">Terms</Link>
        </div>
      </footer>
    </>
  );
}
