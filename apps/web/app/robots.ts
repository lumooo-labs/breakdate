// robots.txt. Owner: web-public. Keeps private areas out of search engines and points at the sitemap.
import type { MetadataRoute } from "next";
import { absoluteUrl } from "@/lib/site";

export default function robots(): MetadataRoute.Robots {
  return {
    // Shared client reports under /r/ stay out; the example report is public on purpose (the longer rule wins).
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/r/example"],
        disallow: ["/app", "/api/", "/r/", "/signin", "/design-system", "/alerts/confirm", "/alerts/unsubscribe"],
      },
    ],
    sitemap: absoluteUrl("/sitemap.xml"),
  };
}
