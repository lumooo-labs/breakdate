// Plain-English one-line summaries of a stored check, for page metadata. Owner: web-checker.
import { formatDate } from "@breakdate/core";
import type { Scan } from "@/lib/db/schema";

/** One sentence for search and link previews, from the newest stored check (database only). */
export function describeCheck(scan: Scan | null, name: string): string {
  if (!scan || scan.status !== "done") {
    return `See which lines in ${name} break when AI models and dev services shut down, with the dates and the safe fixes.`;
  }
  const day = formatDate(scan.createdAt.toISOString().slice(0, 10));
  const at = scan.commitSha ? ` at commit ${scan.commitSha.slice(0, 7)}` : "";
  if (scan.earliestDate) {
    const lines = scan.breakingCount === 1 ? "1 line" : `${scan.breakingCount.toLocaleString("en-US")} lines`;
    const verb = scan.breakingCount === 1 ? "breaks" : "break";
    return `${lines} in ${name} ${verb}. The first date is ${formatDate(scan.earliestDate)}. Checked ${day}${at}.`;
  }
  return `No dated breakages found in ${scan.filesScanned.toLocaleString("en-US")} files of ${name}. Checked ${day}${at}.`;
}
