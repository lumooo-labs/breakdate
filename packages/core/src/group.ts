// Findings grouped by event for display (CLI tables, web pages, client reports).
import type { Finding, FindingGroup } from "./contract.js";
import { compareFindings } from "./scan.js";

/**
 * One group per event and date, sorted by date, then event id. Inside a group, findings are in file, line and column
 * order. Each group counts its findings, the breaking ones (severity "breaks") and the fixable ones.
 * The input is not changed, and the result does not depend on its order.
 */
export function groupFindings(findings: readonly Finding[]): FindingGroup[] {
  const byKey = new Map<string, FindingGroup>();
  for (const f of findings) {
    const key = `${f.date}\u0000${f.eventId}`;
    let g = byKey.get(key);
    if (!g) {
      g = { eventId: f.eventId, date: f.date, daysLeft: f.daysLeft, confidence: f.confidence, findings: [], total: 0, breaking: 0, fixable: 0 };
      byKey.set(key, g);
    }
    g.findings.push(f);
    g.total++;
    if (f.severity === "breaks") g.breaking++;
    if (f.fixable) g.fixable++;
  }
  const groups = [...byKey.values()];
  for (const g of groups) g.findings.sort(compareFindings);
  return groups.sort((a, b) => (a.date !== b.date ? (a.date < b.date ? -1 : 1) : a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0));
}
