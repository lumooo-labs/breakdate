// The paid path on search landing pages, for people with no terminal or a private repo.
// Owner: web-public. Show it only where Breakdate can actually fix the code (the gpt-6-luna rule):
// selling Fix-now for a model it cannot edit would sell a list of manual steps.
import Link from "next/link";
import { formatPlanPrice, PLANS } from "@/lib/site";
import pub from "./public.module.css";

export function FixNowOffer({ id, headingLevel = 2 }: { id: string; headingLevel?: 2 | 3 }) {
  const H = `h${headingLevel}` as const;
  const { fixnow, care } = PLANS;
  return (
    <section className={pub.section} aria-labelledby={`${id}-title`}>
      <H id={`${id}-title`}>No terminal, or a private repo?</H>
      <div className={`${pub.stack} ${pub.measure}`}>
        <p>
          {fixnow.name} is {formatPlanPrice(fixnow)}, with no subscription. Sign in with GitHub, pick one repo, and open a pull request with
          the safe changes from the dashboard. You review and merge it. Access lasts {fixnow.days} days. You see how many lines Breakdate can
          change before you pay.{" "}
          <Link href="/pricing">See pricing</Link>.
        </p>
        <p>
          Look after client apps? {care.name} is {formatPlanPrice(care)} for {care.projects} projects, private repos included, with a monthly
          client report. <Link href="/for-freelancers">How it works for freelancers</Link>.
        </p>
      </div>
    </section>
  );
}
