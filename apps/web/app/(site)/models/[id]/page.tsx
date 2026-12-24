// /models/[id]: one page per model ID with a shutdown date from 1 Jun 2026 on. Owner: web-public;
// the paid box (PrivateRepoBox) is web-offers-legal's.
// Rendered per request, like the landing and the calendar. A cached copy (ISR) kept yesterday's
// day count, title and tense in the HTML that crawlers, link previews and no-JS visitors see, and
// stale-while-revalidate could keep a quiet page wrong for days. The body reads only the bundled
// dataset (no network), so it is cheap. The one database read (founding seats left, only when the
// founding coupon is set up) sits in a Suspense boundary, so the page streams at once and the
// founding line fills in when it is known. Unknown IDs get notFound().
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import type { BreakEvent } from "@breakdate/data";
import { formatDate } from "@breakdate/core";
import { CheckForm } from "@/components/checker/CheckForm";
import { Badge, ConfidenceBadge } from "@/components/ui/Badge";
import { Callout } from "@/components/ui/Callout";
import { CodeBlock } from "@/components/ui/CodeBlock";
import { todayUtc } from "@/components/ui/Countdown";
import { AlertsSignup } from "@/components/public/AlertsSignup";
import { DaysLeft } from "@/components/public/DaysLeft";
import { LunaFix } from "@/components/public/LunaFix";
import { LivePrivateRepoBox, PrivateRepoBox } from "@/components/public/PrivateRepoBox";
import { SourceList, type SourceLike } from "@/components/public/SourceList";
import styles from "@/components/public/Model.module.css";
import pub from "@/components/public/public.module.css";
import { hasLunaRule } from "@/lib/public/events";
import { LUNA, lunaMode } from "@/lib/public/luna";
import { confidenceLabel, isPlatform, providerLabel, providerSurface } from "@/lib/public/providers";
import { pageMetadata } from "@/lib/public/seo";
import { getModelPage, modelHref, primaryEvent } from "@/lib/public/slugs";

export const dynamic = "force-dynamic";

type Params = Promise<{ id: string }>;

/** "shuts it down on", "retired it on": the label above the big date. */
function shutLabel(e: BreakEvent, past: boolean): string {
  if (isPlatform(e.provider)) return past ? "retired it on" : "retires it on";
  return past ? "shut it down on" : "shuts it down on";
}

function shutVerb(e: BreakEvent, past: boolean): string {
  const platform = isPlatform(e.provider);
  if (past) return platform ? "retired" : "shut down";
  return platform ? "retires" : "shuts down";
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { id } = await params;
  const page = getModelPage(id);
  if (!page) return {};
  const today = todayUtc();
  const e = primaryEvent(page.events, today);
  if (!e) return {};
  const past = e.date < today;
  const date = formatDate(e.date);
  const provider = providerLabel(e.provider);
  const rep = e.replacements?.[0];
  const reported = e.confidence === "tracker";
  // Tracker dates come from a community list: search titles and snippets must say so too.
  const who = reported ? `${provider}, reported, check vendor` : provider;
  const title = past ? `${page.id} was shut down on ${date} (${who})` : `${page.id} shutdown date: ${date} (${who})`;
  const fix = hasLunaRule(e)
    ? lunaMode(page.id) === "effort-none"
      ? `The safe fix for Python and JavaScript: ${LUNA.model} with reasoning effort "none".`
      : `The safe fix for Python and JavaScript: ${LUNA.model}, keeping your reasoning effort.`
    : rep
      ? `Listed replacement: ${rep}.`
      : "";
  const claim = reported
    ? `Reported, check vendor: a community list says ${provider} ${shutVerb(e, past)} ${page.id} on ${date}.`
    : `${provider} ${shutVerb(e, past)} ${page.id} on ${date}.`;
  const description = `${claim} ${fix} What breaks, what to change, and a free check for your repo.`
    .replace(/\s+/g, " ")
    .trim();
  return pageMetadata({ title, description, path: `/models/${page.slug}` });
}

function allSources(events: readonly BreakEvent[]): SourceLike[] {
  const seen = new Map<string, SourceLike>();
  for (const e of events) for (const s of e.sources) if (!seen.has(s.url)) seen.set(s.url, s);
  return [...seen.values()];
}

function errorPageFor(provider: string): { href: string; label: string } | undefined {
  if (provider === "openai") return { href: "/errors/model-not-found", label: "model_not_found: what it means" };
  if (provider === "anthropic") return { href: "/errors/anthropic-not-found-error", label: "not_found_error: what it means" };
  if (provider === "azure-openai") return { href: "/errors/azure-openai-410-gone", label: "410 Gone: what it means" };
  return undefined;
}

function SafeFix({ event: e, model }: { event: BreakEvent; model: string }) {
  if (hasLunaRule(e)) return <LunaFix model={model} />;
  const rep = e.replacements ?? [];
  const guide = e.sources[0];
  if (e.provider === "azure-openai") {
    return (
      <div className={`${pub.stack} ${pub.measure}`}>
        <p>
          In Azure, the model value in your code is usually a deployment name you chose. The fix happens on the deployment: deploy a
          replacement model and point your code at that deployment, or let Microsoft upgrade it where it does that automatically.
        </p>
        {rep.length > 0 && (
          <p>
            Microsoft lists <code>{rep.join(", ")}</code> as the replacement.
          </p>
        )}
        <p>
          Breakdate does not edit Azure code. It lists each line and gives you a step for it. Read Microsoft&apos;s page before you move:{" "}
          {guide && (
            <a href={guide.url} rel="noopener">
              {guide.title}
            </a>
          )}
          .
        </p>
      </div>
    );
  }
  return (
    <div className={`${pub.stack} ${pub.measure}`}>
      {rep.length > 0 ? (
        <p>
          {providerLabel(e.provider)} lists <code>{rep.join(", ")}</code> as the replacement. Check what the new model supports before you
          switch: parameters, tools and prices can differ.
        </p>
      ) : (
        <p>{providerLabel(e.provider)} does not name a replacement here. Pick a current model from the vendor&apos;s list and test it on real tasks.</p>
      )}
      <p>
        Breakdate does not change code for this model. It lists every line that uses it, with the date, and a step with the vendor link.
        {guide && (
          <>
            {" "}
            Vendor guide:{" "}
            <a href={guide.url} rel="noopener">
              {guide.title}
            </a>
            .
          </>
        )}
      </p>
    </div>
  );
}

export default async function ModelPage({ params }: { params: Params }) {
  const { id } = await params;
  const page = getModelPage(id);
  if (!page) notFound();
  const today = todayUtc();
  const main = primaryEvent(page.events, today);
  if (!main) notFound();

  const past = main.date < today;
  const provider = providerLabel(main.provider);
  const reps = main.replacements ?? [];
  const others = page.events.filter((e) => e !== main);
  const fineTune = page.events.some((e) => e.fineTunesAffected);
  const errorPage = errorPageFor(main.provider);
  const siblings = [...new Set(page.events.flatMap((e) => e.models ?? []))].filter((m) => m !== page.id);
  // Fix-now is sold only where Breakdate can change the code: the gpt-6-luna rule.
  const fixable = hasLunaRule(main);

  return (
    <div className={`container ${pub.page}`}>
      <div className={styles.head}>
        <div className={pub.intro}>
          <p className={pub.small}>
            <Link href="/models">Model shutdown dates</Link>
          </p>
          <h1 className={styles.title}>
            <span className={styles.id}>{page.id}</span> {past ? "was shut down" : "shutdown date"}
          </h1>
          <p className={pub.lead}>{main.summary}</p>
        </div>
        <div className={styles.dateBlock}>
          <span className={styles.dateLabel}>
            {main.confidence === "tracker" && "Reported: "}
            {provider} {shutLabel(main, past)}
          </span>
          <time dateTime={main.date} className={styles.bigDate}>
            {formatDate(main.date)}
          </time>
          <DaysLeft date={main.date} today={today} />
          <ConfidenceBadge confidence={main.confidence} sourceUrl={main.sources[0]?.url} />
        </div>
      </div>

      <section className={pub.section} aria-labelledby="facts">
        <h2 id="facts">At a glance</h2>
        <dl className={pub.facts}>
          <dt>Model ID</dt>
          <dd>
            <code>{page.id}</code>
          </dd>
          <dt>Provider</dt>
          <dd>{provider}</dd>
          <dt>{past ? "Shut down" : "Shutdown date"}</dt>
          <dd>
            <time dateTime={main.date}>{formatDate(main.date)}</time>
          </dd>
          {main.noticeDate && (
            <>
              <dt>Announced</dt>
              <dd>
                <time dateTime={main.noticeDate}>{formatDate(main.noticeDate)}</time>
              </dd>
            </>
          )}
          <dt>Replacement</dt>
          <dd>{reps.length ? <code>{reps.join(", ")}</code> : "None listed by the vendor"}</dd>
          {main.versions && main.versions.length > 0 && (
            <>
              <dt>Versions</dt>
              <dd>{main.versions.join(", ")}</dd>
            </>
          )}
          <dt>Confidence</dt>
          <dd>{confidenceLabel(main.confidence)}</dd>
        </dl>
      </section>

      {others.length > 0 && (
        <section className={pub.section} aria-labelledby="platforms">
          <h2 id="platforms">Other dates for {page.id}</h2>
          <p className={pub.measure}>
            Cloud platforms that resell a model set their own dates. Use the one for the API your code calls.
          </p>
          <ul className={styles.platforms}>
            {others.map((e) => (
              <li key={e.id} className={styles.platform}>
                <time dateTime={e.date} className={pub.serifDate}>
                  {formatDate(e.date)}
                </time>
                <div className={styles.platformBody}>
                  <p>
                    <strong>{providerLabel(e.provider)}</strong> <Badge tone="neutral">{e.date < today ? "Passed" : "Upcoming"}</Badge>{" "}
                    <ConfidenceBadge confidence={e.confidence} sourceUrl={e.sources[0]?.url} />
                  </p>
                  <p>{e.summary}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className={pub.section} aria-labelledby="breaks">
        <h2 id="breaks">What breaks</h2>
        <div className={`${pub.stack} ${pub.measure}`}>
          <p>
            {past ? "Since" : "From"} {formatDate(main.date)}, requests that name <code>{page.id}</code> through {providerSurface(main.provider)}{" "}
            {past ? "fail" : "will fail"}. That covers model IDs in code, env files and config, and any job or agent that sends them.
          </p>
          {hasLunaRule(main) && lunaMode(page.id) === "effort-none" && (
            <p>
              Changing only the name is not enough. {LUNA.model} runs at reasoning effort &quot;medium&quot; unless told otherwise, and then it
              rejects temperature, top_p and top_logprobs. In Chat Completions it also rejects logprobs and tool calls. Code that sets any of
              those breaks again after a plain rename.
            </p>
          )}
          {errorPage && (
            <p>
              Seeing an error already? <Link href={errorPage.href}>{errorPage.label}</Link>.
            </p>
          )}
        </div>
      </section>

      <section className={pub.section} aria-labelledby="fix">
        <h2 id="fix">The safe fix</h2>
        <SafeFix event={main} model={page.id} />
      </section>

      {fineTune && (
        <section className={pub.section} aria-labelledby="finetune">
          <h2 id="finetune">Fine-tunes of {page.id}</h2>
          <Callout tone="warning" title={`Fine-tunes built on ${page.id} stop on the same day.`}>
            <p>
              A fine-tune cannot move to the new model, and Breakdate never edits fine-tune IDs. Save its answers before the date, so you
              have a baseline to compare the replacement against. <code>breakdate rescue</code> uses your own OpenAI key from the environment
              and never prints it.
            </p>
          </Callout>
          <CodeBlock code={`npx breakdate rescue --list\nnpx breakdate rescue --model <ft-id> --prompts prompts.jsonl --out saved.jsonl`} label="Terminal" />
        </section>
      )}

      <section className={pub.section} aria-labelledby="check">
        <h2 id="check">Check your repo for {page.id}</h2>
        <p className={pub.measure}>
          Paste a public GitHub repo to see every line that uses {page.id} or another model with a shutdown date. For a private repo, run the
          CLI in the project. It uploads nothing.
        </p>
        <CheckForm id="model-check" />
        <CodeBlock code="npx breakdate check" label="Terminal" />
      </section>

      {/* The paid box comes after the free steps (the fix and the free check), never above them. */}
      <Suspense fallback={<PrivateRepoBox id="private-repo" fixable={fixable} subject={page.id} foundingLeft={null} />}>
        <LivePrivateRepoBox id="private-repo" fixable={fixable} subject={page.id} />
      </Suspense>

      <AlertsSignup id="model-watch" />

      {siblings.length > 0 && (
        <section className={pub.section} aria-labelledby="related">
          <h2 id="related">Related model IDs</h2>
          <p className={pub.small}>Named in the same notices as {page.id}.</p>
          <ul className={styles.related}>
            {siblings.map((m) => {
              const href = modelHref(m);
              return <li key={m}>{href ? <Link href={href}>{m}</Link> : <code>{m}</code>}</li>;
            })}
          </ul>
        </section>
      )}

      <section className={pub.section} aria-labelledby="sources">
        <h2 id="sources">Sources</h2>
        <SourceList sources={allSources(page.events)} />
      </section>
    </div>
  );
}
