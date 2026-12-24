#!/usr/bin/env node
// Keeps the dataset table in the root README.md in step with packages/data.
// Reads packages/data/dist/events.json (build it first: npm run build -w @breakdate/data).
//
//   node .github/scripts/readme-dataset.mjs           print the table
//   node .github/scripts/readme-dataset.mjs --check   exit 1 if README.md is out of date (CI)
//   node .github/scripts/readme-dataset.mjs --write   update README.md in place
//
// No dependencies, no network.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const START = "<!-- breakdate:dataset:start -->";
export const END = "<!-- breakdate:dataset:end -->";

const ROOT = new URL("../../", import.meta.url);
export const README_PATH = fileURLToPath(new URL("README.md", ROOT));
export const EVENTS_PATH = fileURLToPath(new URL("packages/data/dist/events.json", ROOT));

/** Display names for provider slugs. Unknown slugs are shown as they are. */
export const PROVIDER_NAMES = {
  openai: "OpenAI",
  "azure-openai": "Azure OpenAI",
  google: "Google",
  "google-vertex": "Google Vertex AI",
  anthropic: "Anthropic",
  mistral: "Mistral",
  "aws-bedrock": "AWS Bedrock",
  cohere: "Cohere",
  dashscope: "DashScope",
  abliteration: "Abliteration",
};

/** Providers with model events and at least this many events get their own row. */
export const OWN_ROW_MIN = 10;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-22" -> "22 Dec 2026" */
export function formatDay(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? "");
  if (!m) throw new Error(`Not an ISO date: ${iso}`);
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}

function name(slug) {
  return PROVIDER_NAMES[slug] ?? slug;
}

function tally(list) {
  const official = list.filter((e) => e.confidence === "official").length;
  return { total: list.length, official, tracker: list.length - official };
}

function joinNames(names) {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** Table rows: big AI providers, then smaller AI providers, then developer services, then the total. */
export function datasetRows(events) {
  const byProvider = new Map();
  for (const e of events) {
    if (!byProvider.has(e.provider)) byProvider.set(e.provider, []);
    byProvider.get(e.provider).push(e);
  }
  const own = [];
  const smallAi = [];
  const services = [];
  for (const [slug, list] of byProvider) {
    const hasModels = list.some((e) => e.kind === "model-retirement");
    if (hasModels && list.length >= OWN_ROW_MIN) own.push({ label: name(slug), ...tally(list) });
    else if (hasModels) smallAi.push({ slug, list });
    else services.push({ slug, list });
  }
  own.sort((a, b) => b.total - a.total || a.label.localeCompare(b.label));
  const rows = [...own];
  if (smallAi.length) {
    const names = smallAi.map((p) => name(p.slug)).sort((a, b) => a.localeCompare(b));
    rows.push({ label: `Other AI providers: ${joinNames(names)}`, ...tally(smallAi.flatMap((p) => p.list)) });
  }
  if (services.length) {
    const n = services.length;
    rows.push({
      label: `Developer services (${n} ${n === 1 ? "provider" : "providers"}): shutdowns, endpoint retirements, price changes`,
      ...tally(services.flatMap((p) => p.list)),
    });
  }
  rows.push({ label: "**Total**", ...tally(events), bold: true });
  return rows;
}

/** The Markdown block that sits between START and END in README.md. */
export function renderDataset(events, asOf) {
  const rows = datasetRows(events);
  const total = rows.at(-1);
  const providers = new Set(events.map((e) => e.provider)).size;
  const fmt = (n, bold) => (bold ? `**${n}**` : String(n));
  const lines = [
    START,
    `Data as of ${formatDay(asOf)}: ${total.total} dated events from ${providers} providers. ` +
      `${total.official} official, ${total.tracker} reported.`,
    "",
    "| Provider | Events | Official | Reported, check vendor |",
    "| --- | ---: | ---: | ---: |",
    ...rows.map((r) => `| ${r.label} | ${fmt(r.total, r.bold)} | ${fmt(r.official, r.bold)} | ${fmt(r.tracker, r.bold)} |`),
    "",
    "Generated from `packages/data` by `node .github/scripts/readme-dataset.mjs --write`. CI fails if this table is out of date.",
    END,
  ];
  return lines.join("\n");
}

/** README text with the block replaced. Throws if the markers are missing. */
export function replaceBlock(readme, block) {
  const a = readme.indexOf(START);
  const b = readme.indexOf(END);
  if (a < 0 || b < 0 || b < a) throw new Error(`README.md needs the markers ${START} and ${END}.`);
  return readme.slice(0, a) + block + readme.slice(b + END.length);
}

export function loadEvents(path = EVENTS_PATH) {
  let raw;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    throw new Error(`Cannot read ${path}. Build the data first: npm run build -w @breakdate/data`);
  }
  const json = JSON.parse(raw);
  if (!Array.isArray(json.events) || typeof json.asOf !== "string") throw new Error(`${path} has no events or asOf.`);
  return json;
}

export function main(argv = process.argv.slice(2)) {
  const { events, asOf } = loadEvents();
  const block = renderDataset(events, asOf);
  if (argv.includes("--write") || argv.includes("--check")) {
    const readme = readFileSync(README_PATH, "utf8");
    const next = replaceBlock(readme, block);
    if (argv.includes("--check")) {
      if (next !== readme) {
        console.error("The dataset table in README.md is out of date. Run: node .github/scripts/readme-dataset.mjs --write");
        return 1;
      }
      console.log("README.md dataset table is up to date.");
      return 0;
    }
    if (next !== readme) writeFileSync(README_PATH, next);
    console.log(next === readme ? "README.md was already up to date." : "Updated the dataset table in README.md.");
    return 0;
  }
  console.log(block);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    process.exitCode = main();
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 2;
  }
}
