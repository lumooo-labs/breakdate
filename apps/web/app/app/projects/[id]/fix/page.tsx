// /app/projects/[id]/fix  "Prepare fix": the exact diff, every change and every manual step, then the
// "Open pull request" button. Reading this page writes nothing to GitHub. Owner: web-dashboard.
import { formatDate } from "@breakdate/core";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { EventDate } from "@/components/dashboard/EventDate";
import { PageMessages } from "@/components/dashboard/PageMessages";
import styles from "@/components/dashboard/dashboard.module.css";
import { ButtonLink } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { CodeBlock } from "@/components/ui/CodeBlock";
import { SubmitButton } from "@/components/ui/SubmitButton";
import { Table, Td, Th } from "@/components/ui/Table";
import { requireUser } from "@/lib/auth";
import { FixError, prepareFix, type PreparedFix } from "@/lib/dashboard/fix";
import { isUuid } from "@/lib/dashboard/http";
import { ERROR_MESSAGES } from "@/lib/dashboard/messages";
import { getProjectDetail } from "@/lib/dashboard/overview";
import { utcDay } from "@/lib/metrics";
import { rateLimit } from "@/lib/rate-limit";

export const metadata: Metadata = { title: "Prepare fix" };
export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Views of this page per project per hour. Each one downloads and scans the repo. */
const FIX_PREVIEWS_PER_HOUR = 10;

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function FixPage({ params, searchParams }: Props) {
  const { id } = await params;
  // layout.tsx already did both checks before the loading screen; these keep the page safe on its own.
  const user = await requireUser({ returnTo: isUuid(id) ? `/app/projects/${id}/fix` : "/app" });
  if (!isUuid(id)) notFound();
  const detail = await getProjectDetail(user.id, id);
  if (!detail) notFound();
  const query = await searchParams;
  const { project } = detail.row;
  const today = utcDay();
  const swapModelOnly = query.swap === "1";

  let fix: PreparedFix | null = null;
  let problem: string | null = null;
  // Each view downloads and scans the repo again, so views per project are limited.
  const views = project.installationId ? await rateLimit({ bucket: "fix-preview", ip: project.id, limit: FIX_PREVIEWS_PER_HOUR, windowSeconds: 3600 }) : null;
  if (!project.installationId) {
    problem = ERROR_MESSAGES["no-app-access"];
  } else if (views && !views.ok) {
    problem = `This fix was prepared ${FIX_PREVIEWS_PER_HOUR} times this hour. Reload this page after ${views.resetAt.toISOString().slice(11, 16)} UTC.`;
  } else {
    try {
      fix = await prepareFix(project, { today }, { swapModelOnly });
    } catch (err) {
      problem = err instanceof FixError ? err.message : ERROR_MESSAGES.github;
    }
  }
  const patchHref = fix ? `/api/projects/${project.id}/patch?base=${fix.baseSha}${swapModelOnly ? "&swap=1" : ""}` : null;

  return (
    <div className={`container ${styles.page}`}>
      <div className={styles.head}>
        <div>
          <p className={styles.kicker}>
            <Link href="/app">Projects</Link> / <Link href={`/app/projects/${project.id}`}>{project.repoFullName}</Link>
          </p>
          <h1>Prepare fix</h1>
          {fix && (
            <p className={styles.lead}>
              Built from commit <span className={styles.mono}>{fix.baseSha.slice(0, 7)}</span> on <span className={styles.mono}>{fix.defaultBranch}</span>, scanned
              today. Nothing is written to GitHub until you click Open pull request.
            </p>
          )}
        </div>
      </div>

      <PageMessages params={query} />

      {fix && (
        <form method="get" action={`/app/projects/${project.id}/fix`} className={styles.inlineForm} aria-label="Fix options">
          <label htmlFor="swap" className={styles.option}>
            <input id="swap" type="checkbox" name="swap" value="1" defaultChecked={swapModelOnly} />
            <span>
              Also change model names in env and config files. I will set reasoning effort myself.{" "}
              <span className="muted">
                gpt-6-luna then runs at its default effort, &quot;medium&quot;, which rejects temperature, top_p, logprobs and Chat Completions tools. Each such
                change gets a manual step.
              </span>
            </span>
          </label>
          <div>
            <SubmitButton variant="secondary" size="sm" pendingLabel="Preparing...">
              Prepare again
            </SubmitButton>
          </div>
        </form>
      )}

      {problem && (
        <Callout tone="danger" role="alert" title="Breakdate could not prepare the fix.">
          <p>{problem}</p>
          <p>
            <Link href={`/app/projects/${project.id}`}>Back to the project</Link>
          </p>
        </Callout>
      )}

      {fix && fix.files.length === 0 && (
        <Callout tone="info" title="There is nothing Breakdate can change safely.">
          <p>
            {fix.manual.length
              ? `Follow the ${fix.manual.length} manual ${fix.manual.length === 1 ? "step" : "steps"} below. Each one says what to change and links the vendor's guide.`
              : "The scan found nothing that needs a change today."}
          </p>
          {fix.manual.length > 0 && !swapModelOnly && (
            <p>If some of them are model names in env or config files, tick &quot;Also change model names in env and config files&quot; above and prepare again.</p>
          )}
        </Callout>
      )}

      {fix && fix.files.length > 0 && (
        <>
          <section className={`${styles.summary} ${styles.summaryEven}`} aria-label="What the pull request will do">
            <dl className={styles.ledger}>
              <div>
                <dt>Changes</dt>
                <dd>{fix.changes.length}</dd>
              </div>
              <div>
                <dt>Files</dt>
                <dd>{fix.files.length}</dd>
              </div>
              <div>
                <dt>Manual steps</dt>
                <dd>{fix.manual.length}</dd>
              </div>
            </dl>
            <form method="post" action={`/api/projects/${project.id}/pull-request`} className={styles.inlineForm}>
              <input type="hidden" name="base" value={fix.baseSha} />
              {swapModelOnly && <input type="hidden" name="swap" value="1" />}
              <p>
                Breakdate creates the branch <span className={styles.mono}>{fix.branch}</span> from <span className={styles.mono}>{fix.defaultBranch}</span> and
                opens a pull request as the Breakdate app. It never pushes to <span className={styles.mono}>{fix.defaultBranch}</span>. You review and merge.
              </p>
              {detail.row.openFixPrs > 0 && (
                <p className="muted">
                  This project already has {detail.row.openFixPrs} open fix pull {detail.row.openFixPrs === 1 ? "request" : "requests"}. A new one is opened
                  on its own branch.
                </p>
              )}
              <div className={styles.actions}>
                <SubmitButton pendingLabel="Opening pull request...">Open pull request</SubmitButton>
                {patchHref && (
                  <ButtonLink href={patchHref} variant="ghost" download>
                    Download .patch
                  </ButtonLink>
                )}
              </div>
              <p className="muted">
                Rather apply it yourself? Download the same change as a .patch file and run <span className={styles.mono}>git apply</span> in the repo. Nothing
                is written to GitHub.
              </p>
            </form>
          </section>

          <section aria-labelledby="diff-title" className={styles.group}>
            <h2 id="diff-title">The diff</h2>
            <CodeBlock code={fix.diff} diff label={`${fix.files.length} ${fix.files.length === 1 ? "file" : "files"}`} ariaLabel="Proposed changes as a diff" />
          </section>

          <section aria-labelledby="changes-title" className={styles.group}>
            <h2 id="changes-title">Every change</h2>
            <Table caption="Every change in the pull request" hideCaption>
              <thead>
                <tr>
                  <Th>Where</Th>
                  <Th>Before</Th>
                  <Th>After</Th>
                  <Th>Rule</Th>
                </tr>
              </thead>
              <tbody>
                {fix.changes.map((c, i) => (
                  <tr key={`${c.file}:${c.line}:${i}`}>
                    <Td>
                      <span className={styles.loc}>
                        {c.file}:{c.line}
                      </span>
                    </Td>
                    <Td>{c.before ? <code>{c.before}</code> : <span className="muted">(added)</span>}</Td>
                    <Td>{c.after ? <code>{c.after}</code> : <span className="muted">(removed)</span>}</Td>
                    <Td>
                      <span className={styles.mono}>{c.ruleId}</span>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </section>
        </>
      )}

      {fix && fix.manual.length > 0 && (
        <section aria-labelledby="manual-title" className={styles.group}>
          <h2 id="manual-title">Manual steps</h2>
          <p className="muted">Breakdate does not change these lines because it cannot be sure the change is safe. The pull request lists them as a checklist.</p>
          <ol className={styles.list}>
            {fix.manual.map((m, i) => (
              <li key={`${m.file}:${m.line}:${i}`}>
                <span className={styles.loc}>
                  {m.file}:{m.line}
                </span>{" "}
                {m.message}
                {m.docsUrl && /^https:\/\//.test(m.docsUrl) && (
                  <>
                    {" "}
                    <a href={m.docsUrl} rel="noopener noreferrer" target="_blank">
                      Docs<span className="visually-hidden"> (opens in a new tab)</span>
                    </a>
                  </>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}

      {fix && fix.events.length > 0 && (
        <section aria-labelledby="sources-title" className={styles.group}>
          <h2 id="sources-title">Dates and sources</h2>
          <ul className={styles.list}>
            {fix.events.map((ev) => (
              <li key={ev.id}>
                {ev.title}: <EventDate date={ev.date} eventId={ev.id} today={today} showSource />
                {ev.sources[0] && <span className="muted"> (source checked {formatDate(ev.sources[0].checkedOn)})</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {fix && (
        <p>
          <ButtonLink href={`/app/projects/${project.id}`} variant="ghost">
            Back to the project
          </ButtonLink>
        </p>
      )}
    </div>
  );
}
