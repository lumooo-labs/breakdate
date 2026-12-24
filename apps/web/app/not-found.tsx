// 404 for the whole app. Owner: web-scaffold. Renders the site chrome itself because the root
// layout has none.
import type { Metadata } from "next";
import { ButtonLink } from "@/components/ui/Button";
import { Footer } from "@/components/site/Footer";
import { Header } from "@/components/site/Header";
import styles from "./not-found.module.css";

export const metadata: Metadata = { title: "Page not found", robots: { index: false } };

export default function NotFound() {
  return (
    <>
      <Header />
      <main id="main" className={`container-narrow ${styles.wrap}`}>
        <h1>Page not found</h1>
        <p className="muted">Check the address for a typo. If a link on this site sent you here, it is our mistake.</p>
        <div className={styles.links}>
          <ButtonLink href="/check">Check a repo</ButtonLink>
          <ButtonLink href="/calendar" variant="secondary">
            See the break calendar
          </ButtonLink>
        </div>
      </main>
      <Footer />
    </>
  );
}
