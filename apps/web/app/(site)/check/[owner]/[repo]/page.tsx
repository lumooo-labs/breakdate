// /check/owner/name: the shareable result of a public repo check. Owner: web-checker.
// Server-rendered. A result the database already has (checkFromCache) is sent at once, with no
// loading screen. Anything that may ask GitHub or scan streams: CheckLoading goes out first, then the
// result replaces it. There is no loading.tsx here on purpose: Next.js would send its fallback with
// every response, so a cached result had two h1 elements before hydration. ?fresh=1 asks GitHub for
// the latest commit instead of reusing a lookup from the last few minutes ("Check the latest commit").
//
// Who may spend the shared GitHub and scan budgets is decided from Fetch Metadata
// (lib/checker/intent.ts). A request that another site started (a link, an <img>, a frame, a form)
// gets the stored result, or a "Check now" button when there is none, and never starts a check.
import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { Suspense } from "react";
import { formatDate } from "@breakdate/core";
import { CheckFailure } from "@/components/checker/CheckFailure";
import { CheckLoading } from "@/components/checker/CheckLoading";
import { CheckResult } from "@/components/checker/CheckResult";
import { FreshCheckForm } from "@/components/checker/FreshCheckForm";
import { StartCheck } from "@/components/checker/StartCheck";
import { Callout } from "@/components/ui/Callout";
import { todayUtc } from "@/components/ui/Countdown";
import {
  checkFromCache,
  checkPublicRepo,
  getLatestPublicCheck,
  getLatestPublicScan,
  INVALID_REPO_MESSAGE,
  type CheckResult as Outcome,
  type CheckSuccess,
} from "@/lib/checker";
import { describeCheck } from "@/lib/checker/describe";
import { checkPermission } from "@/lib/checker/intent";
import { checkPath, parseRepoParams, type RepoRef } from "@/lib/checker/repo-name";
import type { Scan } from "@/lib/db/schema";
import { clientIp } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Params = Promise<{ owner: string; repo: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { owner, repo } = await params;
  const ref = parseRepoParams(owner, repo);
  if (!ref) return { title: "Check a repo", robots: { index: false, follow: true } };
  let latest: Scan | null = null;
  try {
    latest = await getLatestPublicScan(ref.fullName);
  } catch {
    latest = null;
  }
  const name = latest?.repoFullName ?? ref.fullName;
  const title = `${name}: AI model break dates`;
  const description = describeCheck(latest, name);
  const url = checkPath(name);
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { title, description, url, type: "website" },
    twitter: { card: "summary", title, description },
    // Anyone can make a page for any repo, so result pages stay out of search indexes.
    robots: { index: false, follow: true },
  };
}

function movedNotice(check: CheckSuccess, ref: RepoRef) {
  if (check.repo.toLowerCase() === ref.key) return null;
  return (
    <Callout tone="info" role="status">
      <p>
        This repo moved. GitHub now calls it <strong>{check.repo}</strong>. <Link href={checkPath(check.repo)}>Use the new address</Link> to share
        this result.
      </p>
    </Callout>
  );
}

/** A stored result from an earlier day: say so, because finding messages count days from that day. */
function savedNotice(check: CheckSuccess, today: string) {
  if (check.scanDay === today) return null;
  return (
    <Callout tone="info" role="status">
      <p>This is the saved result from {formatDate(check.scanDay)}. Day counts in the finding messages are from that day.</p>
      <FreshCheckForm repo={check.repo} label="Check the latest commit" />
    </Callout>
  );
}

export default async function Page({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const [{ owner, repo }, sp, h] = await Promise.all([params, searchParams, headers()]);
  const today = todayUtc();
  const ref = parseRepoParams(owner, repo);
  if (!ref) {
    return <CheckFailure failure={{ ok: false, reason: "invalid", message: INVALID_REPO_MESSAGE }} input={`${owner}/${repo}`} today={today} />;
  }

  const permission = checkPermission(h);
  if (permission === "stored") {
    const stored = await getLatestPublicCheck(ref.fullName).catch(() => null);
    if (!stored) return <StartCheck repo={ref.fullName} />;
    return (
      <CheckResult
        check={stored}
        today={today}
        notice={
          <>
            {movedNotice(stored, ref)}
            {savedNotice(stored, today)}
          </>
        }
      />
    );
  }

  const fresh = permission === "full" && sp.fresh === "1";
  const cached = fresh ? null : await checkFromCache(ref.fullName);
  if (cached) return outcome(cached, ref, today);

  return (
    <Suspense fallback={<CheckLoading />}>
      <RunCheck repo={ref} fresh={fresh} ip={clientIp(h)} today={today} />
    </Suspense>
  );
}

/** Asks GitHub and scans if it has to. Streams in after the loading screen. */
async function RunCheck({ repo, fresh, ip, today }: { repo: RepoRef; fresh: boolean; ip: string; today: string }) {
  const check = await checkPublicRepo(repo.fullName, { fresh, ip, origin: "web" });
  return outcome(check, repo, today);
}

/** The result, or the failure with the last stored result when the checker is busy or broke. */
async function outcome(check: Outcome, repo: RepoRef, today: string) {
  if (!check.ok) {
    let last: Scan | null = null;
    if (check.reason === "rate-limited" || check.reason === "error") {
      last = await getLatestPublicScan(repo.fullName).catch(() => null);
    }
    return <CheckFailure failure={check} repo={repo.fullName} last={last} today={today} />;
  }
  return <CheckResult check={check} today={check.scanDay} notice={movedNotice(check, repo)} />;
}
