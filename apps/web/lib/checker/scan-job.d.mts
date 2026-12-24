// Types for scan-job.mjs. Owner: web-checker.
import type { Finding, ManualStep, ScanResult, VirtualFile } from "@breakdate/core";

export declare const JOB_MARKER: "breakdate-scan-job";

export interface ScanJobLimits {
  maxDiffChars: number;
  maxManualSteps: number;
  maxStoredFindings: number;
  maxStoredFindingsPerEvent: number;
}

export interface ScanJob {
  files: VirtualFile[];
  /** UTC "YYYY-MM-DD". */
  today: string;
  limits: ScanJobLimits;
}

export interface ScanJobFix {
  diff: string;
  diffTruncated: boolean;
  edits: number;
  filesChanged: number;
  manual: ManualStep[];
  manualTotal: number;
}

export interface ScanJobOutput {
  /** The full scan, except that `findings` is capped (see capFindings). byEvent keeps the full counts. */
  result: ScanResult;
  /** Counts over all findings, before the cap. */
  breakingCount: number;
  fixableCount: number;
  totalFindings: number;
  /** Null if planning the fixes failed. */
  fix: ScanJobFix | null;
}

export declare function capFindings(findings: readonly Finding[], maxTotal: number, maxPerEvent: number): Finding[];
export declare function runScanJob(job: ScanJob): ScanJobOutput;
