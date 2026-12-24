// Root layout. Owner: web-scaffold.
// Header and footer live in app/(site)/layout.tsx, not here, so pages outside the site group
// (white-label client reports under /r, and the dashboard if it wants its own chrome) do not
// show Breakdate branding they should not have.
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { SITE, siteUrl } from "@/lib/site";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl()),
  title: { default: `${SITE.name}: ${SITE.tagline}`, template: `%s | ${SITE.name}` },
  description: SITE.description,
  applicationName: SITE.name,
  authors: [{ name: SITE.maker }],
  creator: SITE.maker,
  publisher: SITE.maker,
  formatDetection: { telephone: false, email: false, address: false },
  // Only what is true for every page. No url, title or description here: a page that sets no
  // openGraph of its own would otherwise share as the home page. Scrapers then fall back to the
  // page's own <title> and description. Public pages set full openGraph via lib/public/seo.ts.
  openGraph: {
    type: "website",
    siteName: SITE.name,
  },
};

export const viewport: Viewport = {
  colorScheme: "light",
  themeColor: "#f3f5f7",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
