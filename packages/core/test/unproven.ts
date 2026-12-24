// Test helper, not a test. Most snippets in the audit tests are one or two lines with no call to a provider, and since
// 22 Dec 2026 such a line is reported as "check this yourself" (Finding.check) instead of a break. Those tests ask a
// different question: does one of the note rules wrongly dismiss the line? This scan counts a check line as the break
// it would be with a call in sight, so the guards keep their meaning. The check rule itself is in audit-r6-proof.test.ts.
import { type ScanOptions, type ScanResult, type VirtualFile, scan } from "../src/index.js";

export function scanCountingChecks(files: VirtualFile[], opts: ScanOptions): ScanResult {
  const r = scan(files, opts);
  return { ...r, findings: r.findings.map((f) => (f.check ? { ...f, severity: "breaks" as const } : f)) };
}
