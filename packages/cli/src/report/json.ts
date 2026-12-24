// Stable machine output for `breakdate check --json`.
// schemaVersion changes only when a field is removed or changes meaning. New fields may be added.
// summary.next is the date to act on: the earliest breaking line due today or later. summary.earliest is the
// oldest breaking date, which is often years past (old model IDs in tests or token tables).
// Counts named breaks, changes, info, fixable and pastBreaks count findings. breakLines, pastBreakLines, changeLines,
// fixableLines, next.lines and nextOfficial.lines count distinct file:line pairs, as the text report does ("N lines
// break").
import type { CheckReport } from "./model.js";

export const CHECK_SCHEMA_VERSION = 1;

export function checkJson(r: CheckReport): unknown {
  const events = r.groups.flatMap((g) =>
    g.events.map((ev) => ({
      id: ev.id,
      kind: ev.event?.kind ?? null,
      provider: ev.provider,
      title: ev.title,
      date: ev.date,
      daysLeft: ev.daysLeft,
      confidence: ev.confidence,
      replacements: ev.event?.replacements ?? [],
      sources: (ev.event?.sources ?? []).map((s) => ({ url: s.url, title: s.title, checkedOn: s.checkedOn })),
      findings: ev.findings.length,
    })),
  );
  return {
    schemaVersion: CHECK_SCHEMA_VERSION,
    tool: { name: r.tool.name, version: r.tool.version, dataAsOf: r.tool.dataAsOf },
    today: r.today,
    root: r.root,
    options: {
      withinDays: r.options.withinDays ?? null,
      failWithinDays: r.options.failWithinDays ?? null,
      includeDocs: r.options.includeDocs,
      ignore: r.options.ignore,
    },
    summary: {
      filesScanned: r.filesScanned,
      filesSkipped: r.filesSkipped,
      findings: r.summary.total,
      breaks: r.summary.breaks,
      changes: r.summary.changes,
      info: r.summary.info,
      fixable: r.summary.fixable,
      files: r.summary.files,
      earliest: r.summary.earliest ?? null,
      hiddenByWithin: r.summary.hiddenByWithin,
      failWithin: r.fail ? { days: r.fail.days, count: r.fail.count, failed: r.fail.failed } : null,
      // Added in 0.1.0 without a schema change (new fields only).
      next: r.summary.next ?? null,
      pastBreaks: r.summary.pastBreaks,
      skippedBy: r.skippedBy,
      notScanned: r.notScanned,
      truncated: r.truncated,
      // Added after 0.1.0 without a schema change (new fields only). next also gained confidence.
      nextOfficial: r.summary.nextOfficial ?? null,
      breakLines: r.summary.breakLines,
      pastBreakLines: r.summary.pastBreakLines,
      changeLines: r.summary.changeLines,
      fixableLines: r.summary.fixableLines,
    },
    events,
    findings: r.findings.map((f) => ({
      file: f.displayFile,
      line: f.line,
      column: f.column,
      endColumn: f.endColumn,
      match: f.match,
      ruleId: f.ruleId,
      eventId: f.eventId,
      severity: f.severity,
      date: f.date,
      daysLeft: f.daysLeft,
      fixable: f.fixable,
      confidence: f.confidence,
      context: f.context,
      model: f.model ?? null,
      replacement: f.replacement ?? null,
      fineTune: f.fineTune ?? false,
      message: f.message,
      docsUrl: f.docsUrl ?? null,
      sourceUrl: f.sourceUrl ?? null,
      failing: f.failing,
      // Added after 0.1.0: true when Breakdate cannot see a call that uses this name. Never a break.
      check: f.check ?? false,
    })),
  };
}

export function renderJson(r: CheckReport): string {
  return JSON.stringify(checkJson(r), null, 2) + "\n";
}
