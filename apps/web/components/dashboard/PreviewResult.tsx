// The counts from "Check it first" on a private repo (lib/dashboard/preview.ts), and what to do
// next. Fix-now is offered only when Breakdate would change at least one line, so nobody pays $19
// for a pull request that would not be opened. Owner: web-dashboard.
// The pay button posts straight to checkout with this repo, so the pass is tied to the repo the
// buyer just saw the counts for (the Stripe webhook reads metadata.repo).
import { SubmitButton } from "@/components/ui/SubmitButton";
import { Callout } from "@/components/ui/Callout";
import type { RepoPreview } from "@/lib/db/schema";
import { formatPlanPrice, formatUsd, PLANS } from "@/lib/site";
import styles from "./dashboard.module.css";

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export function PreviewResult({ preview }: { preview: RepoPreview }) {
  const { fixnow, care } = PLANS;
  if (preview.status !== "done") {
    return (
      <Callout tone="danger" role="alert" title={`Breakdate could not check ${preview.repoFullName}.`}>
        <p>{preview.error ?? "The check did not finish. Try again in a minute."}</p>
      </Callout>
    );
  }
  const commit = preview.commitSha ? ` at commit ${preview.commitSha.slice(0, 7)}` : "";
  return (
    <Callout tone={preview.editCount > 0 ? "info" : "warning"} title={`${preview.repoFullName}${commit}`}>
      <dl className={styles.ledger}>
        <div>
          <dt>Breaking lines</dt>
          <dd>{preview.breakingCount.toLocaleString("en-US")}</dd>
        </div>
        <div>
          <dt>Breakdate can change</dt>
          <dd>{preview.editCount.toLocaleString("en-US")}</dd>
        </div>
        <div>
          <dt>Need you</dt>
          <dd>{preview.manualCount.toLocaleString("en-US")}</dd>
        </div>
      </dl>
      {preview.editCount > 0 ? (
        <>
          <p>
            A fix pull request would change {n(preview.editCount, "line")} in {n(preview.fileCount, "file")}. {n(preview.manualCount, "step")} would stay manual,
            each with written instructions.
          </p>
          <p>
            {fixnow.name}, {formatPlanPrice(fixnow)}: this repo for {fixnow.days} days, with the full scan and that pull request. Or {care.name},{" "}
            {formatPlanPrice(care)}, for {care.projects} projects including private repos.
          </p>
          <form method="post" action="/api/billing/checkout" className={styles.actions}>
            <input type="hidden" name="plan" value="fixnow" />
            <input type="hidden" name="repo" value={preview.repoFullName} />
            <SubmitButton size="sm" pendingLabel="Opening checkout...">{`Pay ${formatUsd(fixnow.priceUsd)} for ${fixnow.name} on ${preview.repoFullName}`}</SubmitButton>
          </form>
        </>
      ) : preview.manualCount > 0 ? (
        <p>
          Breakdate would not change any line in this repo by itself, so {fixnow.name} would not open a pull request. Run{" "}
          <span className={styles.mono}>npx breakdate fix</span> in the repo, free, to see the {n(preview.manualCount, "manual step")} with instructions.
        </p>
      ) : (
        <p>Breakdate found nothing in this repo that needs a change. You do not need {fixnow.name} for it.</p>
      )}
      <p className="muted">Only these counts are kept. Breakdate does not store the code.</p>
    </Callout>
  );
}
