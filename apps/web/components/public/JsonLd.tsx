// Structured data for search engines. Owner: web-public.
// A JSON-LD script is a data block, not code, so the Content Security Policy does not run it.
import { jsonLdText } from "@/lib/public/seo";

export function JsonLd({ data }: { data: unknown }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdText(data) }} />;
}
