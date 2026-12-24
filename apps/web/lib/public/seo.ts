// Page metadata for public pages. Owner: web-public.
//
// Next merges metadata shallowly: a page that sets `openGraph` replaces the root layout's whole
// openGraph object, including the image from app/opengraph-image.tsx. So every public page sets
// its own title, description, URL and image here, and shares stay specific to the page.
import type { Metadata } from "next";
import { SITE } from "@/lib/site";

export const OG_IMAGE = { url: "/opengraph-image", width: 1200, height: 630, alt: `${SITE.name}: ${SITE.tagline}` } as const;

export interface PageMetaInput {
  /** Page title; the root layout adds " | Breakdate" unless absoluteTitle. */
  title: string;
  description: string;
  /** Path on this site, e.g. "/pricing". Used for the canonical URL and og:url. */
  path: string;
  absoluteTitle?: boolean;
  /** Extra alternates, e.g. the RSS feed. */
  feeds?: { rss?: string; ics?: string };
}

export function pageMetadata({ title, description, path, absoluteTitle, feeds }: PageMetaInput): Metadata {
  const fullTitle = absoluteTitle ? title : `${title} | ${SITE.name}`;
  const types: Record<string, string> = {};
  if (feeds?.rss) types["application/rss+xml"] = feeds.rss;
  if (feeds?.ics) types["text/calendar"] = feeds.ics;
  return {
    title: absoluteTitle ? { absolute: title } : title,
    description,
    alternates: { canonical: path, ...(Object.keys(types).length ? { types } : {}) },
    openGraph: {
      type: "website",
      siteName: SITE.name,
      title: fullTitle,
      description,
      url: path,
      images: [OG_IMAGE],
    },
    twitter: { card: "summary_large_image", title: fullTitle, description, images: [OG_IMAGE.url] },
  };
}

/** Text for a <script type="application/ld+json">: JSON with "<" escaped so it cannot close the tag. */
export function jsonLdText(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
