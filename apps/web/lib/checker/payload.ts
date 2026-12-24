// JSON shape of a check result for /api/check (and the CLI later). Owner: web-checker.
import type { CheckSuccess } from "./index";
import { badgePath, checkPath } from "./repo-name";
import { absoluteUrl } from "@/lib/site";

/**
 * The JSON shape of a result. `summary` counts the whole scan. `findings` is the stored list, which
 * is capped for very large repos (up to 100 per event and 5,000 in all): `summary.stored` says how
 * many it holds and `summary.capped` whether some were left out.
 */
export function checkPayload(c: CheckSuccess) {
  const findings = c.result.findings;
  const total = Math.max(c.totalFindings, findings.length);
  return {
    ok: true as const,
    repo: c.repo,
    commitSha: c.commitSha,
    defaultBranch: c.defaultBranch,
    cached: Boolean(c.cached),
    scannedAt: c.scannedAt,
    dataAsOf: c.dataAsOf,
    url: absoluteUrl(checkPath(c.repo)),
    badgeUrl: absoluteUrl(badgePath(c.repo)),
    summary: {
      filesScanned: c.result.filesScanned,
      findings: total,
      breaking: c.breakingCount,
      fixable: c.fixableCount,
      stored: findings.length,
      capped: total > findings.length,
      earliest: c.result.earliest ?? null,
      byEvent: c.result.byEvent,
    },
    fix: c.fix ? { edits: c.fix.edits, filesChanged: c.fix.filesChanged, manualSteps: c.fix.manualTotal } : null,
    findings,
  };
}

export type CheckPayload = ReturnType<typeof checkPayload>;
