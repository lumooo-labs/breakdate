// Site footer. Owner: web-scaffold. Every link here points at a real page or repo path.
import { DATA_AS_OF } from "@breakdate/data";
import { formatDate } from "@breakdate/core";
import { SITE } from "@/lib/site";
import { Logo } from "./Logo";
import styles from "./Footer.module.css";

const GROUPS: { heading: string; links: { href: string; label: string; external?: boolean }[] }[] = [
  {
    heading: "Product",
    links: [
      { href: "/check", label: "Check a repo" },
      { href: "/calendar", label: "Break calendar" },
      { href: "/alerts", label: "Email alerts" },
      { href: "/pricing", label: "Pricing" },
      { href: "/for-freelancers", label: "For freelancers" },
      { href: "/licence-keys", label: "Licence keys" },
      { href: "/faq", label: "FAQ" },
    ],
  },
  {
    heading: "Open source",
    links: [
      { href: SITE.repoUrl, label: "GitHub repo", external: true },
      { href: SITE.npmUrl, label: "npm package", external: true },
      { href: SITE.actionUrl, label: "GitHub Action", external: true },
      { href: SITE.switchlistUrl, label: "Switch list", external: true },
      { href: SITE.issuesUrl, label: "Issues and help", external: true },
    ],
  },
  {
    heading: "Legal",
    links: [
      { href: "/privacy", label: "Privacy" },
      { href: "/terms", label: "Terms" },
      { href: SITE.licensingUrl, label: "Licences", external: true },
    ],
  },
];

export function Footer() {
  return (
    <footer className={`${styles.footer} on-ink no-print`}>
      <div className={`container ${styles.grid}`}>
        <div className={styles.brand}>
          <p className={styles.name}>
            <Logo />
          </p>
          <p className={styles.tagline}>{SITE.tagline}</p>
          <p className="muted">
            Data as of <time dateTime={DATA_AS_OF}>{formatDate(DATA_AS_OF)}</time>.
          </p>
        </div>
        {GROUPS.map((g) => (
          <nav key={g.heading} aria-label={g.heading}>
            <p className={styles.heading}>{g.heading}</p>
            <ul className={styles.list}>
              {g.links.map((l) => (
                <li key={l.href}>
                  <a href={l.href} {...(l.external ? { rel: "noopener" } : {})}>
                    {l.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className={`container ${styles.legal}`}>
        <p>
          Packages, CLI, Action and agent skill: {SITE.licences.packages}. This site: {SITE.licences.web}. Switch list:{" "}
          {SITE.licences.switchlist}.
        </p>
        <p>Made by {SITE.maker}.</p>
      </div>
    </footer>
  );
}
