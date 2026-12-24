// Free email sign-up block for public pages: repo alerts or the weekly Switch List. Owner: web-public.
// Renders nothing when email is not switched on (no RESEND_API_KEY or EMAIL_FROM), so no page
// offers a form that can only fail. The form itself belongs to web-alerts.
import type { ReactNode } from "react";
import Link from "next/link";
import { WatchForm } from "@/components/alerts/WatchForm";
import { emailConfigured } from "@/lib/email/send";
import pub from "./public.module.css";

export interface AlertsSignupProps {
  /** Unique on the page. The form's id, and the base of the heading id. */
  id: string;
  title?: string;
  children?: ReactNode;
  headingLevel?: 2 | 3;
  /** Class for the section. Default: the public page section. */
  className?: string;
  /** When set, the section is wrapped in a div with this class (layout spacing on the landing). */
  outerClassName?: string;
}

export function AlertsSignup({
  id,
  title = "Get the weekly Switch List, or watch a public repo",
  children,
  headingLevel = 2,
  className,
  outerClassName,
}: AlertsSignupProps) {
  if (!emailConfigured()) return null;
  const H = `h${headingLevel}` as const;
  const section = (
    <section className={className ?? pub.section} aria-labelledby={`${id}-title`}>
      <div className={pub.stack}>
        <H id={`${id}-title`}>{title}</H>
        {children ?? (
          <p className={pub.measure}>
            Free email. Add a public GitHub repo and Breakdate emails you 30, 7 and 1 day before the first date that breaks it. Leave the
            repo empty to get only the Switch List: every Monday, what AI models and dev services switch off in the next 90 days.{" "}
            <Link href="/alerts">More about alerts</Link>.
          </p>
        )}
      </div>
      <WatchForm id={id} />
    </section>
  );
  return outerClassName ? <div className={outerClassName}>{section}</div> : section;
}
