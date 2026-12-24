// Public site chrome: skip link, header, main, footer, tab icon. Owner: web-scaffold.
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { brandIcons } from "@/components/site/brand-icon";
import { Footer } from "@/components/site/Footer";
import { Header } from "@/components/site/Header";

export const metadata: Metadata = {
  icons: { icon: [...brandIcons.icon] },
};

export default function SiteLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <Header />
      <main id="main" tabIndex={-1}>
        {children}
      </main>
      <Footer />
    </>
  );
}
