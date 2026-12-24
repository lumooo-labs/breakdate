import type { BreakEvent } from "./types.js";

const ISO = /^\d{4}-\d{2}-\d{2}$/;
/** host[:port][/path], e.g. "api.val.town" or "www.googleapis.com/customsearch/v1" */
const HOST_ENDPOINT = /^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?(\/\S*)?$/i;
const KINDS = new Set(["model-retirement", "endpoint-retirement", "service-shutdown", "price-change", "free-tier-cut"]);

function isRealDate(s: string): boolean {
  if (!ISO.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Problems with an event's `redirect` field (see BreakEvent.redirect). */
function redirectProblems(e: BreakEvent, where: string): string[] {
  if (e.kind !== "model-retirement") return [`${where}: redirect only belongs on model-retirement events`];
  const raw: unknown = e.redirect;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return [`${where}: redirect must be an object`];
  const r = raw as Record<string, unknown>;
  const out: string[] = [];
  if (r.to !== undefined) {
    if (typeof r.to !== "string" || !r.to.trim() || r.to !== r.to.trim()) out.push(`${where}: redirect.to must be a non-empty model ID`);
    else if (e.models?.includes(r.to)) out.push(`${where}: redirect.to must not be a model this event retires`);
  } else if (!e.replacements?.[0]) out.push(`${where}: redirect needs to or a replacement`);
  for (const k of ["billedAsTarget", "newProjectsFail"] as const) {
    if (r[k] !== undefined && typeof r[k] !== "boolean") out.push(`${where}: redirect.${k} must be true or false`);
  }
  return out;
}

/** Returns a list of human-readable problems. Empty list means valid. */
export function validateEvents(list: BreakEvent[]): string[] {
  const out: string[] = [];
  const ids = new Set<string>();
  const officialModelKeys = new Map<string, string>();
  for (const e of list) {
    const where = `event ${e.id || "(no id)"}`;
    if (!e.id || !/^[a-z0-9][a-z0-9.-]*$/.test(e.id)) out.push(`${where}: id must be a lowercase slug`);
    if (ids.has(e.id)) out.push(`${where}: duplicate id`);
    ids.add(e.id);
    if (!KINDS.has(e.kind)) out.push(`${where}: unknown kind ${e.kind}`);
    if (!e.provider || !/^[a-z0-9-]+$/.test(e.provider)) out.push(`${where}: provider must be a lowercase slug`);
    if (!e.title || e.title.length > 120) out.push(`${where}: title missing or too long`);
    if (!isRealDate(e.date)) out.push(`${where}: bad date ${e.date}`);
    if (e.noticeDate && !isRealDate(e.noticeDate)) out.push(`${where}: bad noticeDate ${e.noticeDate}`);
    if (e.confidence !== "official" && e.confidence !== "tracker") out.push(`${where}: bad confidence`);
    if (!e.sources?.length) out.push(`${where}: needs at least one source`);
    for (const s of e.sources ?? []) {
      if (!/^https:\/\//.test(s.url)) out.push(`${where}: source url must be https`);
      if (!isRealDate(s.checkedOn)) out.push(`${where}: source checkedOn must be an ISO date`);
      if (!s.title) out.push(`${where}: source needs a title`);
    }
    if (!e.summary) out.push(`${where}: summary missing`);
    if (/\u2014|\u2013/.test(e.title + e.summary)) out.push(`${where}: no em or en dashes in user-facing text`);
    if (e.versions !== undefined) {
      if (e.kind !== "model-retirement") out.push(`${where}: versions only belong on model-retirement events`);
      else if (!e.versions.length) out.push(`${where}: versions must not be empty`);
      for (const v of e.versions) if (!v || v !== v.trim()) out.push(`${where}: bad version "${v}"`);
    }
    if (e.redirect !== undefined) out.push(...redirectProblems(e, where));
    for (const ep of e.endpoints ?? []) {
      const bare = typeof ep === "string" ? ep.trim().replace(/^https?:\/\//i, "") : "";
      if (!bare.startsWith("/") && !HOST_ENDPOINT.test(bare)) out.push(`${where}: endpoint "${ep}" must start with / or be host[/path]`);
    }
    if (e.detect !== undefined) {
      if (!Array.isArray(e.detect) || !e.detect.length) out.push(`${where}: detect must be a non-empty list`);
      for (const r of Array.isArray(e.detect) ? e.detect : []) {
        if (!r || (r.files === undefined && r.pattern === undefined)) {
          out.push(`${where}: each detect rule needs files or pattern`);
          continue;
        }
        if (r.files !== undefined && (typeof r.files !== "string" || !r.files.trim())) out.push(`${where}: detect files must be a glob`);
        if (r.contains !== undefined) {
          if (r.files === undefined || r.pattern !== undefined) out.push(`${where}: detect contains goes with files and no pattern`);
          try {
            new RegExp(r.contains, "m");
          } catch {
            out.push(`${where}: detect contains does not compile: ${r.contains}`);
          }
        }
        if (r.label !== undefined && (typeof r.label !== "string" || !r.label.trim())) out.push(`${where}: detect label must not be empty`);
        if (r.severity !== undefined && r.severity !== "changes") out.push(`${where}: detect severity must be "changes" or left out`);
        if (r.pattern !== undefined) {
          let re: RegExp | null = null;
          try {
            re = new RegExp(r.pattern, "gm");
          } catch {
            out.push(`${where}: detect pattern does not compile: ${r.pattern}`);
          }
          if (re && re.test("")) out.push(`${where}: detect pattern must not match the empty string`);
        }
      }
    }
    if (e.kind === "model-retirement") {
      if (!e.models?.length) out.push(`${where}: model-retirement needs models`);
      for (const m of e.models ?? []) {
        if (m !== m.trim() || !m) out.push(`${where}: bad model id "${m}"`);
        if (e.confidence === "official") {
          const key = `${e.provider}:${m}`;
          const prev = officialModelKeys.get(key);
          if (prev) out.push(`${where}: model ${m} already listed officially in ${prev}`);
          officialModelKeys.set(key, e.id);
        }
      }
    }
  }
  return out;
}
