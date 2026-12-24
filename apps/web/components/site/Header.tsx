// Site header. Owner: web-scaffold. Static on purpose: it does not read the session, so public
// pages stay cacheable. "Sign in" goes to /signin, which sends signed-in people on to /app.
import Link from "next/link";
import { buttonClass } from "@/components/ui/Button";
import { SITE } from "@/lib/site";
import { Logo } from "./Logo";
import { MobileMenu } from "./MobileMenu";
import { NavLink } from "./NavLink";
import styles from "./Header.module.css";

const LINKS = [
  { href: "/check", label: "Check a repo" },
  { href: "/calendar", label: "Calendar" },
  { href: "/for-freelancers", label: "For client work" },
  { href: "/pricing", label: "Pricing" },
] as const;

/** On a phone there is room for the rest. */
const MORE = [{ href: "/alerts", label: "Email alerts" }] as const;

function Docs() {
  return (
    <a href={SITE.docsUrl} className={styles.link} rel="noopener">
      Docs<span className="visually-hidden"> (on GitHub)</span>
    </a>
  );
}

export function Header() {
  return (
    <header className={`${styles.header} no-print`}>
      <div className={`container ${styles.inner}`}>
        <Link href="/" className={styles.logo}>
          <Logo />
        </Link>
        <nav className={styles.nav} aria-label="Main">
          <ul className={styles.list}>
            {LINKS.map((l) => (
              <li key={l.href}>
                <NavLink href={l.href} className={styles.link}>
                  {l.label}
                </NavLink>
              </li>
            ))}
            <li>
              <Docs />
            </li>
          </ul>
          <Link href="/signin" className={buttonClass({ variant: "secondary", size: "sm" })}>
            Sign in
          </Link>
        </nav>
        <MobileMenu className={styles.menu} buttonClassName={styles.menuButton}>
          <ul className={styles.menuPanel}>
            {[...LINKS, ...MORE].map((l) => (
              <li key={l.href}>
                <NavLink href={l.href} className={styles.link}>
                  {l.label}
                </NavLink>
              </li>
            ))}
            <li>
              <Docs />
            </li>
            <li>
              <NavLink href="/signin" className={styles.link}>
                Sign in
              </NavLink>
            </li>
          </ul>
        </MobileMenu>
      </div>
    </header>
  );
}
