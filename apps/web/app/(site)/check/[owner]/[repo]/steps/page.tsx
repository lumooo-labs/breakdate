// /check/owner/name/steps: every stored manual step of the newest check, 50 a page (?page=).
// Owner: web-weight. Reads the stored result only: it never starts a check.
import type { Metadata } from "next";
import { CheckFailure } from "@/components/checker/CheckFailure";
import { StartCheck } from "@/components/checker/StartCheck";
import { StepsList } from "@/components/checker/StepsList";
import { todayUtc } from "@/components/ui/Countdown";
import { INVALID_REPO_MESSAGE } from "@/lib/checker";
import { parsePage, stepsPath } from "@/lib/checker/pages";
import { listMetadata, repoRef, storedCheck } from "../stored";

export const dynamic = "force-dynamic";

type Params = Promise<{ owner: string; repo: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export async function generateMetadata({ params, searchParams }: { params: Params; searchParams: SearchParams }): Promise<Metadata> {
  const [{ owner, repo }, sp] = await Promise.all([params, searchParams]);
  const ref = repoRef(owner, repo);
  if (!ref) return { title: "Check a repo", robots: { index: false, follow: true } };
  const check = await storedCheck(ref.fullName);
  const name = check?.repo ?? ref.fullName;
  return listMetadata(
    `${name}: steps to do by hand`,
    `The changes in ${name} that need a person before AI models and dev services shut down, with links to the vendor guides.`,
    stepsPath(name, parsePage(sp.page, Number.MAX_SAFE_INTEGER)),
  );
}

export default async function Page({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const [{ owner, repo }, sp] = await Promise.all([params, searchParams]);
  const today = todayUtc();
  const ref = repoRef(owner, repo);
  if (!ref) return <CheckFailure failure={{ ok: false, reason: "invalid", message: INVALID_REPO_MESSAGE }} input={`${owner}/${repo}`} today={today} />;
  const check = await storedCheck(ref.fullName);
  if (!check) return <StartCheck repo={ref.fullName} />;
  return <StepsList check={check} page={sp.page} today={today} />;
}
