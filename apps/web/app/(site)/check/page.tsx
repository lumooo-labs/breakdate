// /check: the paste-a-repo form. /check?repo=owner/name redirects to the shareable
// /check/owner/name. Owner: web-checker.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { formatDate } from "@breakdate/core";
import { DATA_AS_OF, events, type EventKind } from "@breakdate/data";
import { CheckForm } from "@/components/checker/CheckForm";
import styles from "@/components/checker/checker.module.css";
import { INVALID_REPO_MESSAGE } from "@/lib/checker";
import { limitsText } from "@/lib/checker/github";
import { DEFAULT_EXTRACT_LIMITS } from "@/lib/repo-files";
import { checkPath, parseRepoInput } from "@/lib/checker/repo-name";
import { formatPlanPrice, PLANS } from "@/lib/site";

const DESCRIPTION =
  "Paste a public GitHub repo. See every line that breaks when AI models and dev services shut down, with the date and the safe fix.";

export const metadata: Metadata = {
  title: "Check a repo",
  description: DESCRIPTION,
  alternates: { canonical: "/check" },
  openGraph: { title: "Check a repo", description: DESCRIPTION, url: "/check", type: "website" },
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const KIND_WORDS: Record<EventKind, string> = {
  "model-retirement": "model shutdowns",
  "endpoint-retirement": "endpoint retirements",
  "service-shutdown": "service shutdowns",
  "price-change": "price changes",
  "free-tier-cut": "free tier cuts",
};

function kindsText(): string {
  const order = Object.keys(KIND_WORDS) as EventKind[];
  const present = order.filter((k) => events.some((e) => e.kind === k)).map((k) => KIND_WORDS[k]);
  if (present.length <= 1) return present.join("");
  return `${present.slice(0, -1).join(", ")} and ${present[present.length - 1]}`;
}

export default async function Page({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const raw = Array.isArray(sp.repo) ? sp.repo[0] : sp.repo;
  let error: string | undefined;
  if (typeof raw === "string" && raw.trim() !== "") {
    const ref = parseRepoInput(raw);
    if (ref) redirect(checkPath(ref.fullName));
    error = INVALID_REPO_MESSAGE;
  }
  const providers = new Set(events.map((e) => e.provider)).size;

  return (
    <div className={`container ${styles.intro}`}>
      <h1 className={styles.introTitle}>Check a public repo</h1>
      <p className={styles.lead}>
        Paste a GitHub repo. Breakdate downloads the public code, scans it in memory and lists every line that breaks when an AI model or dev
        service shuts down, with the date and the safe fix.
      </p>
      <CheckForm defaultValue={typeof raw === "string" ? raw.slice(0, 200) : undefined} error={error} />
      <ul className={styles.facts}>
        <li>
          <h2>What it looks for</h2>
          <p>
            {events.length.toLocaleString("en-US")} dated events from {providers} providers: {kindsText()}. Data as of{" "}
            <time dateTime={DATA_AS_OF}>{formatDate(DATA_AS_OF)}</time>. <Link href="/calendar">See the calendar</Link>.
          </p>
        </li>
        <li>
          <h2>What it reads</h2>
          <p>
            Public repos only, at the latest commit of the default branch. Text files up to{" "}
            {Math.round(DEFAULT_EXTRACT_LIMITS.maxFileBytes / (1024 * 1024))} MB. Vendored folders, build output and lockfiles are skipped.
            Limits: a {limitsText()}.
          </p>
        </li>
        <li>
          <h2>What it keeps</h2>
          <p>
            The results and a short preview of the safe fixes, so you can share the result page. Not a copy of the repo. The checker sets no cookies.
          </p>
        </li>
        <li>
          <h2>Private repos</h2>
          <p>
            Run <code>npx breakdate check</code> in your project. It works offline and never uploads code. For a fix pull request,{" "}
            {PLANS.fixnow.name} is {formatPlanPrice(PLANS.fixnow)}. <Link href="/pricing">See pricing</Link>.
          </p>
        </li>
      </ul>
    </div>
  );
}
