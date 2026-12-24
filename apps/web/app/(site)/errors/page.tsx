// /errors: index of the error pages. Owner: web-public.
import type { Metadata } from "next";
import Link from "next/link";
import pub from "@/components/public/public.module.css";
import { ERROR_PAGES } from "@/lib/public/errors";
import { providerLabel } from "@/lib/public/providers";
import { pageMetadata } from "@/lib/public/seo";

export const metadata: Metadata = pageMetadata({
  title: "AI API errors after a model shutdown",
  description:
    "What model_not_found, not_found_error, 410 Gone and other errors mean when an AI model may have been shut down, and what to check first.",
  path: "/errors",
});

export default function ErrorsIndex() {
  return (
    <div className={`container ${pub.page}`}>
      <div className={pub.intro}>
        <h1>Errors you may see after a model shutdown</h1>
        <p className={pub.lead}>
          A not-found error does not always mean a model was shut down. Each page quotes the vendor&apos;s own docs and checks the simple
          causes first.
        </p>
      </div>
      <ul className={pub.rows}>
        {ERROR_PAGES.map((p) => (
          <li key={p.slug} className={pub.split}>
            <span className={pub.small}>{providerLabel(p.provider)}</span>
            <div className={pub.stack}>
              <h2 className={pub.rowTitle}>
                <Link href={`/errors/${p.slug}`}>{p.title}</Link>
              </h2>
              <p className={pub.small}>{p.description}</p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
