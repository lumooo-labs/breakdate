// Plain-English summary for a non-technical client. Owner: web-billing-reports.
// Pure: every number and date comes from the report data, which comes from real scans and
// @breakdate/data. Nothing is guessed. White-label safe: never names Breakdate.
import { formatDate } from "@breakdate/core";
import type { ReportData, ReportRisk } from "./data";

const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

function when(days: number): string {
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  return `${days} days from today`;
}

function dateText(r: Pick<ReportRisk, "date" | "confidence">): string {
  return r.confidence === "tracker" ? `${formatDate(r.date)} (reported, check vendor)` : formatDate(r.date);
}

function span(from: string, to: string): string {
  return from === to ? `on ${formatDate(from)}` : `from ${formatDate(from)} to ${formatDate(to)}`;
}

export function summarize(d: Omit<ReportData, "summary">): string[] {
  const apps = d.projects.length;
  if (apps === 0) return ["There are no apps in this report yet."];

  const out: string[] = [];
  const notChecked = d.projects.filter((p) => p.status === "not-checked").length;
  if (notChecked === apps) {
    return [`${apps === 1 ? "The app has not" : `None of the ${apps} apps has`} been checked yet, so there is nothing to report.`];
  }

  const range = span(d.period.from, d.period.to);
  if (d.scansRun === 0) {
    out.push(`No checks ran ${range}. The results below are from the last check before that.`);
  } else {
    const all = apps === 1 ? "the app" : apps === 2 ? "both apps" : `all ${apps} apps`;
    const which = d.projectsChecked === apps ? all : `${d.projectsChecked} of ${apps} apps`;
    out.push(`${n(d.scansRun, "check", "checks")} ran on ${which} ${range}.`);
  }

  const past = d.risks.filter((r) => r.daysLeft < 0);
  const upcoming = d.risks.filter((r) => r.daysLeft >= 0);
  const atRisk = new Set(d.risks.flatMap((r) => r.apps)).size;

  if (d.risks.length === 0) {
    out.push("No app uses an AI model or service that has a shutdown date on our list.");
  } else {
    out.push(`${n(atRisk, "app uses", "apps use")} an AI model or service with a set shutdown or change date.`);
    const gone = past.find((r) => r.severity === "breaks");
    if (gone) {
      out.push(`${n(gone.apps.length, "app still uses", "apps still use")} something that stopped on ${dateText(gone)}: ${gone.title}. It may already be failing.`);
    }
    const next = upcoming.find((r) => r.severity === "breaks") ?? upcoming[0];
    if (next) {
      const where = `${n(next.lines, "line", "lines")} of code in ${n(next.apps.length, "app", "apps")}`;
      const effect = next.severity === "breaks" ? `${next.lines === 1 ? "stops" : "stop"} working then unless changed` : `${next.lines === 1 ? "is" : "are"} affected`;
      out.push(`The next date is ${dateText(next)}, ${when(next.daysLeft)}: ${next.title}. ${where} ${effect}.`);
    }
  }

  if (d.fixesMerged !== null) {
    out.push(d.fixesMerged === 0 ? "No fixes were merged in this period." : `${n(d.fixesMerged, "fix was", "fixes were")} merged in this period.`);
  }
  if (notChecked > 0) out.push(`${n(notChecked, "app has", "apps have")} not been checked yet.`);
  return out;
}

/** The one sentence a client should take away. Counts apps with something that stops working, not settings that change. */
export function headline(d: Omit<ReportData, "summary">): string {
  const apps = d.projects.length;
  if (apps === 0) return "No apps in this report yet";
  if (d.projects.every((p) => p.status === "not-checked")) return "Not checked yet";
  const breaking = d.risks.filter((r) => r.severity === "breaks");
  if (breaking.length === 0) return d.risks.length === 0 ? "Nothing needs a change" : "Nothing stops working";
  const past = breaking.filter((r) => r.daysLeft < 0);
  const group = past.length > 0 ? past : breaking.filter((r) => r.date === breaking.reduce((a, b) => (b.date < a ? b.date : a), breaking[0]!.date));
  const hit = new Set(group.flatMap((r) => r.apps)).size;
  const who = `${hit} of ${n(apps, "app", "apps")} ${hit === 1 ? "needs" : "need"} a change`;
  return past.length > 0 ? `${who} now` : `${who} by ${formatDate(group[0]!.date)}`;
}
