// Site chrome: links, icon and root metadata. Owner: web-scaffold.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { metadata as rootMetadata } from "@/app/layout";
import { metadata as siteMetadata } from "@/app/(site)/layout";
import { BRAND_ICON_DATA_URL, BRAND_ICON_SVG } from "./brand-icon";
import { Footer } from "./Footer";
import { Header } from "./Header";

describe("site chrome", () => {
  it("links to email alerts from the header and the footer", () => {
    const header = renderToStaticMarkup(<Header />);
    const footer = renderToStaticMarkup(<Footer />);
    expect(header).toContain('href="/alerts"');
    expect(footer).toContain('href="/alerts"');
    expect(footer).toContain("Email alerts");
    for (const html of [header, footer]) expect(html).not.toMatch(/[\u2013\u2014]/);
  });

  it("gives Breakdate pages a tab icon, and only through the site layout", () => {
    const icons = siteMetadata.icons as { icon: { url: string; type: string }[] };
    expect(icons.icon[0]!.url).toBe(BRAND_ICON_DATA_URL);
    expect(icons.icon[0]!.type).toBe("image/svg+xml");
    expect(BRAND_ICON_DATA_URL.startsWith("data:image/svg+xml,")).toBe(true);
    expect(decodeURIComponent(BRAND_ICON_DATA_URL.slice("data:image/svg+xml,".length))).toBe(BRAND_ICON_SVG);
    expect(BRAND_ICON_SVG).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 32 32">.*<\/svg>$/);
    // The root layout also wraps white-label reports under /r: no Breakdate icon there.
    expect(rootMetadata.icons).toBeUndefined();
  });

  it("keeps page-specific Open Graph fields out of the root layout", () => {
    // A page without its own openGraph must not share as the home page (og:url "/").
    expect(rootMetadata.openGraph).toEqual({ type: "website", siteName: "Breakdate" });
  });
});
