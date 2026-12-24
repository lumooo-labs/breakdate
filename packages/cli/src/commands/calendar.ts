// breakdate calendar: upcoming shutdowns from the bundled dataset. No network.
import { daysBetween } from "@breakdate/core";
import { DATA_AS_OF, events, type BreakEvent, type EventKind } from "@breakdate/data";
import { flag, list, parseArgs, positionalsAtMost, str, type OptSpec } from "../args.js";
import { UsageError } from "../config.js";
import type { Ctx } from "../context.js";
import { closest, confidenceLabel, formatDate, pad, parseDays, plural, providerName } from "../util.js";
import { VERSION } from "../version.js";
import { colorsFor, TODAY_OPT, todayFrom } from "./shared.js";

export const CALENDAR_OPTS: OptSpec[] = [
  { name: "within", type: "string", example: "like --within 90d" },
  { name: "provider", type: "list", example: "like --provider openai" },
  { name: "kind", type: "list", example: "like --kind model-retirement" },
  { name: "json", type: "boolean" },
  TODAY_OPT,
];

export const CALENDAR_SCHEMA_VERSION = 1;
const DEFAULT_WITHIN = 90;

const KINDS: readonly EventKind[] = ["model-retirement", "endpoint-retirement", "service-shutdown", "price-change", "free-tier-cut"];
const KIND_ALIASES: Record<string, EventKind> = {
  model: "model-retirement",
  models: "model-retirement",
  endpoint: "endpoint-retirement",
  endpoints: "endpoint-retirement",
  service: "service-shutdown",
  services: "service-shutdown",
  price: "price-change",
  prices: "price-change",
  "free-tier": "free-tier-cut",
};

/** Split repeated and comma-separated values: --provider openai,anthropic --provider google */
function splitValues(values: string[]): string[] {
  return values.flatMap((v) => v.split(",")).map((v) => v.trim().toLowerCase()).filter(Boolean);
}

export interface CalendarEntry {
  event: BreakEvent;
  daysLeft: number;
}

export function upcoming(today: string, withinDays: number, providers: string[], kinds: EventKind[]): CalendarEntry[] {
  return events
    .map((event) => ({ event, daysLeft: daysBetween(today, event.date) }))
    .filter((x) => x.daysLeft >= 0 && x.daysLeft <= withinDays)
    .filter((x) => providers.length === 0 || providers.includes(x.event.provider))
    .filter((x) => kinds.length === 0 || kinds.includes(x.event.kind))
    .sort((a, b) => (a.event.date !== b.event.date ? (a.event.date < b.event.date ? -1 : 1) : a.event.id < b.event.id ? -1 : 1));
}

export async function calendarCommand(ctx: Ctx, argv: string[]): Promise<number> {
  const p = parseArgs(argv, CALENDAR_OPTS, "calendar");
  positionalsAtMost(p, 0, "calendar");
  const today = todayFrom(p, ctx);
  const withinRaw = str(p, "within");
  const withinDays = withinRaw !== undefined ? parseDays(withinRaw, "--within") : DEFAULT_WITHIN;

  const known = [...new Set(events.map((e) => e.provider))].sort();
  const providers = splitValues(list(p, "provider"));
  for (const pr of providers) {
    if (!known.includes(pr)) {
      const hint = closest(pr, known);
      throw new UsageError(`Unknown provider "${pr}".${hint ? ` Did you mean ${hint}?` : ""} Known providers: ${known.join(", ")}.`);
    }
  }
  const kinds = splitValues(list(p, "kind")).map((k) => {
    const kind = (KINDS as readonly string[]).includes(k) ? (k as EventKind) : KIND_ALIASES[k];
    if (!kind) throw new UsageError(`Unknown kind "${k}". Use one of: ${KINDS.join(", ")}.`);
    return kind;
  });

  const list_ = upcoming(today, withinDays, providers, kinds);
  if (flag(p, "json")) {
    ctx.stdout.write(
      JSON.stringify(
        {
          schemaVersion: CALENDAR_SCHEMA_VERSION,
          tool: { name: "breakdate", version: VERSION, dataAsOf: DATA_AS_OF },
          today,
          withinDays,
          filters: { providers, kinds },
          events: list_.map(({ event: e, daysLeft }) => ({
            id: e.id,
            date: e.date,
            daysLeft,
            provider: e.provider,
            providerName: providerName(e.provider),
            kind: e.kind,
            title: e.title,
            confidence: e.confidence,
            confidenceLabel: confidenceLabel(e.confidence),
            models: e.models ?? [],
            replacements: e.replacements ?? [],
            source: e.sources[0] ? { url: e.sources[0].url, title: e.sources[0].title, checkedOn: e.sources[0].checkedOn } : null,
            summary: e.summary,
          })),
        },
        null,
        2,
      ) + "\n",
    );
    return 0;
  }

  const c = colorsFor(p, ctx);
  const quiet = flag(p, "quiet");
  const filterText = [
    providers.length ? `provider ${providers.join(", ")}` : "",
    kinds.length ? `kind ${kinds.join(", ")}` : "",
  ]
    .filter(Boolean)
    .join("; ");
  const head = `${plural(list_.length, "event")} in the next ${plural(withinDays, "day")}, from ${formatDate(today)}${filterText ? ` (${filterText})` : ""}. Data as of ${formatDate(DATA_AS_OF)}.`;
  if (list_.length === 0) {
    ctx.stdout.write(`No events in the next ${plural(withinDays, "day")}${filterText ? ` for ${filterText}` : ""}. Data as of ${formatDate(DATA_AS_OF)}. Try --within 365d.\n`);
    return 0;
  }
  const rows = list_.map(({ event: e, daysLeft }) => ({
    date: formatDate(e.date),
    days: daysLeft === 0 ? "today" : plural(daysLeft, "day"),
    provider: providerName(e.provider),
    title: e.title,
    conf: confidenceLabel(e.confidence),
    tracker: e.confidence === "tracker",
    soon: daysLeft <= 30,
    source: e.sources[0]?.url ?? "",
  }));
  const w = {
    date: Math.max(...rows.map((r) => r.date.length)),
    days: Math.max(...rows.map((r) => r.days.length)),
    provider: Math.max(...rows.map((r) => r.provider.length)),
    title: Math.min(80, Math.max(...rows.map((r) => r.title.length))),
    conf: Math.max(...rows.map((r) => r.conf.length)),
  };
  const out: string[] = [];
  if (!quiet) out.push(c.bold(head), "");
  for (const r of rows) {
    const days = pad(r.days, w.days);
    out.push(
      [
        pad(r.date, w.date),
        r.soon ? c.red(days) : days,
        pad(r.provider, w.provider),
        pad(r.title, w.title),
        r.tracker ? c.yellow(pad(r.conf, w.conf)) : c.dim(pad(r.conf, w.conf)),
        c.dim(r.source),
      ].join("  "),
    );
  }
  ctx.stdout.write(out.join("\n") + "\n");
  return 0;
}
