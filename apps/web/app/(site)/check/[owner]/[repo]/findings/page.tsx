// /check/owner/name/findings: every stored finding of the newest check, 50 a page (?page=), or one
// event's findings (?event=). The result page links here for everything it leaves out.
// Owner: web-weight. Reads the stored result only: it never starts a check.
import type { Metadata } from "next";
import { getEvent } from "@breakdate/data";
import { CheckFailure } from "@/components/checker/CheckFailure";
import { FindingsList } from "@/components/checker/FindingsList";
import { StartCheck } from "@/components/checker/StartCheck";
import { todayUtc } from "@/components/ui/Countdown";
import { INVALID_REPO_MESSAGE } from "@/lib/checker";
import { findingsPath, parsePage } from "@/lib/checker/pages";
import { listMetadata, one, repoRef, storedCheck } from "../stored";

export const dynamic = "force-dynamic";

type Params = Promise<{ owner: string; repo: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export async function generateMetadata({ params, searchParams }: { params: Params; searchParams: SearchParams }): Promise<Metadata> {
  const [{ owner, repo }, sp] = await Promise.all([params, searchParams]);
  const ref = repoRef(owner, repo);
  if (!ref) return { title: "Check a repo", robots: { index: false, follow: true } };
  const check = await storedCheck(ref.fullName);
  const name = check?.repo ?? ref.fullName;
  const event = one(sp.event);
  const ev = event && check?.result.findings.some((f) => f.eventId === event) ? getEvent(event) : undefined;
  const eventId = ev ? event : undefined;
  const title = ev ? `${name}: ${ev.title}` : `${name}: every finding`;
  const description = ev
    ? `Every line in ${name} that ${ev.title.replace(/^Reported: /, "")} affects, with the date, what to do and the source.`
    : `Every line in ${name} that breaks when an AI model or dev service shuts down, with the date and the source.`;
  const page = parsePage(sp.page, Number.MAX_SAFE_INTEGER);
  return listMetadata(title, description, findingsPath(name, { event: eventId, page }));
}

export default async function Page({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const [{ owner, repo }, sp] = await Promise.all([params, searchParams]);
  const today = todayUtc();
  const ref = repoRef(owner, repo);
  if (!ref) return <CheckFailure failure={{ ok: false, reason: "invalid", message: INVALID_REPO_MESSAGE }} input={`${owner}/${repo}`} today={today} />;
  const check = await storedCheck(ref.fullName);
  if (!check) return <StartCheck repo={ref.fullName} />;
  return <FindingsList check={check} event={one(sp.event)} page={sp.page} today={today} />;
}
