// The CPU-heavy part of a public check: scan(), planFixes() and the fix preview diff. Owner: web-checker.
//
// Plain JavaScript on purpose: lib/checker/isolate.ts runs this file as a worker thread (with a heap
// limit and a hard timeout), and Node loads a worker file without any TypeScript step. The same
// functions run inline when a worker cannot start. Types are in scan-job.d.mts.
//
// No database, network or clock here. The caller passes `today`.
import { isMainThread, parentPort, workerData } from "node:worker_threads";
import { applyEdits, planFixes, scan, unifiedDiff } from "@breakdate/core";

/** workerData.marker of a scan job, so this file only acts as a worker when started as one. */
export const JOB_MARKER = "breakdate-scan-job";

function compareFindings(a, b) {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  if (a.file !== b.file) return a.file < b.file ? -1 : 1;
  return a.line - b.line || a.column - b.column;
}

/**
 * The findings to store for a large result. Every event keeps its earliest findings (by file and
 * line) up to `maxPerEvent`; if that is still more than `maxTotal`, the per-event share shrinks
 * until it fits, so every event still appears. Unchanged (same array) when nothing is cut.
 */
export function capFindings(findings, maxTotal, maxPerEvent) {
  const byEvent = new Map();
  for (const f of findings) {
    let list = byEvent.get(f.eventId);
    if (!list) byEvent.set(f.eventId, (list = []));
    list.push(f);
  }
  const keptWith = (quota) => {
    let n = 0;
    for (const list of byEvent.values()) n += Math.min(list.length, quota);
    return n;
  };
  let quota = maxPerEvent;
  if (keptWith(quota) > maxTotal) {
    let lo = 0;
    let hi = maxPerEvent;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (keptWith(mid) <= maxTotal) lo = mid;
      else hi = mid - 1;
    }
    quota = lo;
  }
  if (quota === 0) return [...findings].sort(compareFindings).slice(0, maxTotal);
  let cut = false;
  for (const list of byEvent.values()) if (list.length > quota) cut = true;
  if (!cut) return findings;
  const out = [];
  for (const list of byEvent.values()) out.push(...list.sort(compareFindings).slice(0, quota));
  return out.sort(compareFindings);
}

function buildFix(files, result, today, limits) {
  const plan = planFixes(files, result, { today });
  const touched = new Set(plan.edits.map((e) => e.file));
  const before = files.filter((f) => touched.has(f.path));
  let diff = touched.size ? unifiedDiff(before, applyEdits(before, plan.edits)) : "";
  let diffTruncated = false;
  if (diff.length > limits.maxDiffChars) {
    const cut = diff.lastIndexOf("\n", limits.maxDiffChars);
    diff = diff.slice(0, cut > 0 ? cut + 1 : limits.maxDiffChars);
    diffTruncated = true;
  }
  return {
    diff,
    diffTruncated,
    edits: plan.edits.length,
    filesChanged: touched.size,
    manual: plan.manual.slice(0, limits.maxManualSteps),
    manualTotal: plan.manual.length,
  };
}

/** Scan, count, plan the safe fixes and cap the stored findings. Throws only if scan() throws. */
export function runScanJob(job) {
  const { files, today, limits } = job;
  const full = scan(files, { today });
  let breakingCount = 0;
  let fixableCount = 0;
  for (const f of full.findings) {
    if (f.severity === "breaks") breakingCount++;
    if (f.fixable) fixableCount++;
  }
  let fix = null;
  try {
    fix = buildFix(files, full, today, limits);
  } catch (err) {
    console.warn("[breakdate] checker: could not plan fixes:", err instanceof Error ? err.message : "unknown error");
  }
  const findings = capFindings(full.findings, limits.maxStoredFindings, limits.maxStoredFindingsPerEvent);
  return {
    result: { ...full, findings },
    breakingCount,
    fixableCount,
    totalFindings: full.findings.length,
    fix,
  };
}

// Started as a worker by lib/checker/isolate.ts: say it loaded, run the one job, send the result.
if (!isMainThread && parentPort && workerData && workerData.marker === JOB_MARKER) {
  parentPort.postMessage({ type: "started" });
  try {
    parentPort.postMessage({ type: "done", output: runScanJob(workerData.job) });
  } catch (err) {
    parentPort.postMessage({ type: "failed", message: err instanceof Error ? err.message : "unknown error" });
  }
}
