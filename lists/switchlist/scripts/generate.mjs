#!/usr/bin/env node
// @ts-check
/**
 * The Switch List generator.
 *
 * Reads the Breakdate dataset (packages/data/dist/events.json) and writes:
 *   README.md            the public list, grouped by month
 *   feed.json            JSON Feed 1.1
 *   switchlist.ics       iCalendar, one all-day event per entry
 *   email/weekly.md      weekly email, Markdown
 *   email/weekly.html    weekly email, HTML
 *
 * Plain Node 22, no dependencies. Output depends only on --today, the data
 * file and config.json, so the same inputs always give the same bytes.
 *
 * Usage:
 *   node lists/switchlist/scripts/generate.mjs --today 2026-12-22
 *   node lists/switchlist/scripts/generate.mjs --today 2026-12-22 --check
 *
 * Part of lists/switchlist, licensed CC BY 4.0. Made by Lumooo Labs.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const HERE = dirname(fileURLToPath(import.meta.url));
export const LIST_DIR = resolve(HERE, "..");
export const DEFAULT_DATA_PATH = resolve(LIST_DIR, "../../packages/data/dist/events.json");
export const DEFAULT_CONFIG_PATH = resolve(LIST_DIR, "config.json");

/** Output files, relative to the output folder. */
export const OUTPUT_FILES = Object.freeze([
  "README.md",
  "feed.json",
  "switchlist.ics",
  "email/weekly.md",
  "email/weekly.html",
]);

/**
 * @typedef {{ url: string, title: string, checkedOn: string }} Source
 * @typedef {{ name: string, url: string, note?: string }} Alternative
 * @typedef {{
 *   id: string, kind: string, provider: string, title: string, date: string,
 *   noticeDate?: string, models?: string[], replacements?: string[],
 *   fineTunesAffected?: boolean, endpoints?: string[],
 *   confidence: "official" | "tracker", sources: Source[],
 *   migrationRules?: string[], summary: string, alternatives?: Alternative[]
 * }} BreakEvent
 * @typedef {{ asOf: string, events: BreakEvent[] }} Dataset
 * @typedef {{
 *   siteUrl: string, alertsPath: string, repoUrl: string, branch: string,
 *   listPath: string, uidDomain: string, windowMonths: number, recentDays: number,
 *   modelsPath: string, modelPagesSince: string
 * }} Config
 * @typedef {string | { code: string } | { link: string, href: string } | { strong: string }} Seg
 * @typedef {{ date: string, provider: string, kind: string, confidence: string, events: BreakEvent[] }} Group
 */

/** @type {Readonly<Config>} */
export const DEFAULT_CONFIG = Object.freeze({
  siteUrl: "https://breakdate.dev",
  alertsPath: "/alerts",
  repoUrl: "https://github.com/lumooo-labs/breakdate",
  branch: "main",
  listPath: "lists/switchlist",
  uidDomain: "breakdate.dev",
  windowMonths: 12,
  recentDays: 30,
  // Model pages on the Breakdate site (apps/web/app/(site)/models/[id]). Same cut-off as
  // MODEL_PAGES_SINCE in apps/web/lib/public/slugs.ts. An empty modelsPath turns the links off.
  modelsPath: "/models",
  modelPagesSince: "2026-06-01",
});

/* ------------------------------------------------------------------ dates */

const DAY_MS = 86_400_000;
const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** @param {string} iso @returns {[number, number, number]} */
function isoParts(iso) {
  const m = ISO_RE.exec(String(iso));
  if (!m) throw new Error(`Not an ISO date (YYYY-MM-DD): ${iso}`);
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const back = new Date(Date.UTC(y, mo - 1, d));
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) {
    throw new Error(`Not a real calendar date: ${iso}`);
  }
  return [y, mo, d];
}

/** @param {string} iso */
export function isIsoDate(iso) {
  try {
    isoParts(iso);
    return true;
  } catch {
    return false;
  }
}

/** @param {string} iso */
function toUtcMs(iso) {
  const [y, mo, d] = isoParts(iso);
  return Date.UTC(y, mo - 1, d);
}

/** @param {number} ms */
function fromUtcMs(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (negative if `to` is earlier). */
export function daysBetween(/** @type {string} */ from, /** @type {string} */ to) {
  return Math.round((toUtcMs(to) - toUtcMs(from)) / DAY_MS);
}

export function addDays(/** @type {string} */ iso, /** @type {number} */ n) {
  return fromUtcMs(toUtcMs(iso) + n * DAY_MS);
}

/** Same day n months later. Day overflow rolls forward (29 Feb + 12 months = 1 Mar). */
export function addMonths(/** @type {string} */ iso, /** @type {number} */ n) {
  const [y, mo, d] = isoParts(iso);
  return fromUtcMs(Date.UTC(y, mo - 1 + n, d));
}

/** "2027-01-14" -> "14 Jan 2027" */
export function formatDate(/** @type {string} */ iso) {
  const [y, mo, d] = isoParts(iso);
  return `${d} ${MONTHS_SHORT[mo - 1]} ${y}`;
}

/** "2027-01-14" -> "January 2027" */
export function monthLabel(/** @type {string} */ iso) {
  const [y, mo] = isoParts(iso);
  return `${MONTHS_LONG[mo - 1]} ${y}`;
}

/** "22 Nov to 21 Dec 2026", or with both years when they differ. */
export function formatRange(/** @type {string} */ from, /** @type {string} */ to) {
  const [fy, fm, fd] = isoParts(from);
  const [ty] = isoParts(to);
  const start = fy === ty ? `${fd} ${MONTHS_SHORT[fm - 1]}` : formatDate(from);
  return `${start} to ${formatDate(to)}`;
}

/** 0 -> "today", 1 -> "1 day left", n -> "n days left" */
export function daysLeftText(/** @type {number} */ n) {
  if (n === 0) return "today";
  if (n === 1) return "1 day left";
  return `${n} days left`;
}

/** 1 -> "1 day ago", n -> "n days ago" */
export function daysAgoText(/** @type {number} */ n) {
  return n === 1 ? "1 day ago" : `${n} days ago`;
}

/** @param {number} n @param {string} one @param {string} many */
function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many}`;
}

/* ------------------------------------------------------------------- text */

/**
 * House style: no em or en dashes in anything we publish. Number ranges
 * become "to", other dashes become commas. Runs of whitespace collapse.
 */
export function cleanText(/** @type {unknown} */ value) {
  return String(value ?? "")
    .replace(/(\d)\s*[\u2012\u2013]\s*(\d)/g, "$1 to $2")
    .replace(/\s*[\u2012\u2013\u2014\u2015]\s*/g, ", ")
    .replace(/\s+/g, " ")
    .trim();
}

/** @param {string} s */
function stripTrailingPeriod(s) {
  return s.replace(/[.\s]+$/, "");
}

/** Escape text for Markdown. Underscores inside words stay as they are. */
export function mdEscape(/** @type {string} */ s) {
  return String(s)
    .replace(/[\\`*[\]<$~]/g, "\\$&")
    .replace(/_/g, (m, offset, str) => {
      const before = str[offset - 1] ?? "";
      const after = str[offset + 1] ?? "";
      return /[A-Za-z0-9]/.test(before) && /[A-Za-z0-9]/.test(after) ? "_" : "\\_";
    });
}

/** Make a URL safe inside a Markdown link target. */
function mdHref(/** @type {string} */ href) {
  return href.replace(/[ ()<>]/g, (c) => ({ " ": "%20", "(": "%28", ")": "%29", "<": "%3C", ">": "%3E" })[c] ?? c);
}

export function htmlEscape(/** @type {string} */ s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Escape a TEXT value for iCalendar (RFC 5545 section 3.3.11). */
export function icsEscape(/** @type {string} */ s) {
  return String(s)
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

const utf8 = new TextEncoder();

/**
 * Fold one content line so no physical line is longer than 75 octets
 * (RFC 5545 section 3.1). Never splits a UTF-8 character.
 */
export function foldIcsLine(/** @type {string} */ line) {
  if (utf8.encode(line).length <= 75) return line;
  /** @type {string[]} */
  const out = [];
  let cur = "";
  let curBytes = 0;
  let limit = 75;
  for (const ch of line) {
    const b = utf8.encode(ch).length;
    if (curBytes + b > limit) {
      out.push(cur);
      cur = "";
      curBytes = 0;
      limit = 74; // continuation lines start with one space
    }
    cur += ch;
    curBytes += b;
  }
  out.push(cur);
  return out.join("\r\n ");
}

/** GitHub's heading anchor for simple headings like "January 2027". */
export function githubSlug(/** @type {string} */ heading) {
  return heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .trim()
    .replace(/\s/g, "-");
}

/* -------------------------------------------------------------- rich text */

/** @param {string} v @returns {Seg} */
const code = (v) => ({ code: v });
/** @param {string} v @param {string} href @returns {Seg} */
const link = (v, href) => ({ link: v, href });
/** @param {string} v @returns {Seg} */
const strong = (v) => ({ strong: v });

/**
 * Join pieces as "a, b and c".
 * @param {Seg[][]} items @param {string} [conj]
 * @returns {Seg[]}
 */
function joinSegs(items, conj = "and") {
  /** @type {Seg[]} */
  const out = [];
  items.forEach((item, i) => {
    if (i > 0) out.push(i === items.length - 1 ? ` ${conj} ` : ", ");
    out.push(...item);
  });
  return out;
}

/** @param {Seg[]} segs */
export function renderMd(segs) {
  return segs
    .map((s) => {
      if (typeof s === "string") return mdEscape(s);
      if ("code" in s) return "`" + s.code + "`";
      if ("link" in s) return `[${mdEscape(s.link)}](${mdHref(s.href)})`;
      return `**${mdEscape(s.strong)}**`;
    })
    .join("");
}

/** @param {Seg[]} segs @param {{ email?: boolean }} [opts] */
export function renderHtml(segs, opts = {}) {
  const linkStyle = opts.email ? ' style="color:#1a4fd6;text-decoration:underline;"' : "";
  const codeStyle = opts.email
    ? ' style="font-family:Menlo,Consolas,monospace;font-size:15px;background:#f2f2f2;padding:0 3px;overflow-wrap:break-word;"'
    : "";
  return segs
    .map((s) => {
      if (typeof s === "string") return htmlEscape(s);
      if ("code" in s) return `<code${codeStyle}>${htmlEscape(s.code)}</code>`;
      if ("link" in s) return `<a href="${htmlEscape(s.href)}"${linkStyle}>${htmlEscape(s.link)}</a>`;
      return `<strong>${htmlEscape(s.strong)}</strong>`;
    })
    .join("");
}

/** Plain text: links become "text <url>". @param {Seg[]} segs */
export function renderText(segs) {
  return segs
    .map((s) => {
      if (typeof s === "string") return s;
      if ("code" in s) return s.code;
      if ("link" in s) return s.link === s.href || s.href.replace(/^https?:\/\//, "") === s.link ? s.href : `${s.link} <${s.href}>`;
      return s.strong;
    })
    .join("");
}

/* ----------------------------------------------------------------- labels */

const PROVIDER_LABELS = {
  openai: "OpenAI",
  "azure-openai": "Microsoft Foundry",
  google: "Google",
  "google-vertex": "Vertex AI",
  "google-cloud": "Google Cloud",
  "aws-bedrock": "Amazon Bedrock",
  aws: "AWS",
  anthropic: "Anthropic",
  mistral: "Mistral",
  cohere: "Cohere",
  dashscope: "Alibaba Cloud (DashScope)",
  abliteration: "Abliteration",
  heroku: "Heroku",
  cloudflare: "Cloudflare",
  firebase: "Firebase",
  github: "GitHub",
  auth0: "Auth0",
  circleci: "CircleCI",
  railway: "Railway",
  "val-town": "Val Town",
  stripe: "Stripe",
  leancloud: "LeanCloud",
  reddit: "Reddit",
  sourcegraph: "Sourcegraph",
  netlify: "Netlify",
  gadget: "Gadget",
  "lemon-squeezy": "Lemon Squeezy",
  pipedream: "Pipedream",
  instant: "Instant",
  twilio: "Twilio",
  atlassian: "Atlassian",
};

/** Where model calls go, for "Code that calls X through ..." */
const PROVIDER_SURFACES = {
  openai: "the OpenAI API",
  "azure-openai": "Azure OpenAI or Microsoft Foundry",
  google: "the Gemini API",
  "google-vertex": "Vertex AI",
  "aws-bedrock": "Amazon Bedrock",
  anthropic: "the Anthropic API",
  mistral: "the Mistral API",
  cohere: "the Cohere API",
};

const KIND_LABELS = {
  "model-retirement": "Model shutdown",
  "endpoint-retirement": "API or feature shutdown",
  "service-shutdown": "Service shutdown",
  "price-change": "Price change",
  "free-tier-cut": "Free tier cut",
};

export function providerLabel(/** @type {string} */ slug) {
  const known = /** @type {Record<string, string>} */ (PROVIDER_LABELS)[slug];
  if (known) return known;
  return slug
    .split(/[-_]/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ");
}

function providerSurface(/** @type {string} */ slug) {
  return /** @type {Record<string, string>} */ (PROVIDER_SURFACES)[slug] ?? providerLabel(slug);
}

export function kindLabel(/** @type {string} */ kind) {
  return /** @type {Record<string, string>} */ (KIND_LABELS)[kind] ?? "Change";
}

/** "official" or "reported, check vendor" */
export function confidenceLabel(/** @type {BreakEvent} */ e) {
  return e.confidence === "official" ? "official" : "reported, check vendor";
}

/** @param {string} s */
function capitalize(s) {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

/* ---------------------------------------------------------------- loading */

/**
 * Check the dataset shape and clean every text field. Throws on anything
 * that would put a date on the page without a source.
 * @param {unknown} raw
 * @returns {Dataset}
 */
export function prepareData(raw) {
  const obj = /** @type {any} */ (raw);
  if (!obj || typeof obj !== "object" || !Array.isArray(obj.events)) {
    throw new Error("events.json must be an object with an \"events\" array.");
  }
  if (!isIsoDate(obj.asOf)) throw new Error(`events.json "asOf" is not an ISO date: ${obj.asOf}`);
  const seen = new Set();
  /** @type {BreakEvent[]} */
  const events = obj.events.map((/** @type {any} */ e, /** @type {number} */ i) => {
    const where = `event ${i} (${e && e.id})`;
    if (!e || typeof e.id !== "string" || !/^[a-z0-9][a-z0-9._-]*$/.test(e.id)) throw new Error(`${where}: bad id`);
    if (seen.has(e.id)) throw new Error(`${where}: duplicate id`);
    seen.add(e.id);
    if (!isIsoDate(e.date)) throw new Error(`${where}: date is not an ISO date`);
    if (typeof e.title !== "string" || !e.title.trim()) throw new Error(`${where}: missing title`);
    if (typeof e.summary !== "string" || !e.summary.trim()) throw new Error(`${where}: missing summary`);
    if (e.confidence !== "official" && e.confidence !== "tracker") throw new Error(`${where}: confidence must be official or tracker`);
    if (typeof e.provider !== "string" || !e.provider) throw new Error(`${where}: missing provider`);
    if (!Array.isArray(e.sources) || e.sources.length === 0) throw new Error(`${where}: needs at least one source`);
    const sources = e.sources.map((/** @type {any} */ s) => {
      if (!s || typeof s.url !== "string" || !/^https?:\/\//.test(s.url)) throw new Error(`${where}: source needs an http(s) url`);
      if (!isIsoDate(s.checkedOn)) throw new Error(`${where}: source checkedOn is not an ISO date`);
      return { url: s.url, title: cleanText(s.title || s.url), checkedOn: s.checkedOn };
    });
    /** @type {BreakEvent} */
    const out = {
      id: e.id,
      kind: String(e.kind || ""),
      provider: e.provider,
      title: stripTrailingPeriod(cleanText(e.title)),
      date: e.date,
      confidence: e.confidence,
      sources,
      summary: cleanText(e.summary),
    };
    if (isIsoDate(e.noticeDate)) out.noticeDate = e.noticeDate;
    if (Array.isArray(e.models) && e.models.length) out.models = e.models.map(String);
    if (Array.isArray(e.replacements) && e.replacements.length) out.replacements = e.replacements.map(String);
    if (e.fineTunesAffected === true) out.fineTunesAffected = true;
    if (Array.isArray(e.endpoints) && e.endpoints.length) out.endpoints = e.endpoints.map(String);
    if (Array.isArray(e.migrationRules) && e.migrationRules.length) out.migrationRules = e.migrationRules.map(String);
    if (Array.isArray(e.alternatives) && e.alternatives.length) {
      out.alternatives = e.alternatives
        .filter((/** @type {any} */ a) => a && typeof a.url === "string" && /^https?:\/\//.test(a.url))
        .map((/** @type {any} */ a) => {
          /** @type {Alternative} */
          const alt = { name: cleanText(a.name || a.url), url: a.url };
          if (a.note) alt.note = cleanText(a.note);
          return alt;
        });
      if (!out.alternatives?.length) delete out.alternatives;
    }
    return out;
  });
  return { asOf: obj.asOf, events };
}

/** @param {string} path @returns {Dataset} */
export function loadData(path) {
  if (!existsSync(path)) {
    throw new Error(`Data file not found: ${path}. Build it first: npm run build -w @breakdate/data`);
  }
  return prepareData(JSON.parse(readFileSync(path, "utf8")));
}

/**
 * @param {Partial<Config>} [overrides]
 * @param {string} [path]
 * @returns {Config}
 */
export function loadConfig(overrides = {}, path = DEFAULT_CONFIG_PATH) {
  const fromFile = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
  /** @type {Config} */
  const cfg = { ...DEFAULT_CONFIG, ...fromFile };
  for (const [k, v] of Object.entries(overrides)) {
    if (v !== undefined && v !== "") /** @type {any} */ (cfg)[k] = v;
  }
  for (const key of /** @type {const} */ (["siteUrl", "repoUrl"])) {
    if (!/^https:\/\/[^\s]+$/.test(cfg[key])) throw new Error(`config ${key} must be an https URL`);
    cfg[key] = cfg[key].replace(/\/+$/, "");
  }
  if (!cfg.alertsPath.startsWith("/")) cfg.alertsPath = `/${cfg.alertsPath}`;
  cfg.listPath = cfg.listPath.replace(/^\/+|\/+$/g, "");
  cfg.modelsPath = String(cfg.modelsPath ?? "").replace(/\/+$/, "");
  if (cfg.modelsPath && !cfg.modelsPath.startsWith("/")) cfg.modelsPath = `/${cfg.modelsPath}`;
  if (!isIsoDate(cfg.modelPagesSince)) throw new Error("config modelPagesSince must be an ISO date (YYYY-MM-DD)");
  if (!Number.isInteger(cfg.windowMonths) || cfg.windowMonths < 1) throw new Error("config windowMonths must be a whole number of 1 or more");
  if (!Number.isInteger(cfg.recentDays) || cfg.recentDays < 0) throw new Error("config recentDays must be a whole number of 0 or more");
  return cfg;
}

/** @param {Config} cfg */
export function deriveUrls(cfg) {
  const gh = /^https:\/\/github\.com\/([^/]+\/[^/]+)$/.exec(cfg.repoUrl);
  const rawBase = gh
    ? `https://raw.githubusercontent.com/${gh[1]}/${cfg.branch}/${cfg.listPath}`
    : `${cfg.repoUrl}/raw/${cfg.branch}/${cfg.listPath}`;
  return {
    site: cfg.siteUrl,
    alerts: cfg.siteUrl + cfg.alertsPath,
    repo: cfg.repoUrl,
    issuesNew: `${cfg.repoUrl}/issues/new`,
    home: `${cfg.repoUrl}/tree/${cfg.branch}/${cfg.listPath}`,
    readme: `${cfg.repoUrl}/blob/${cfg.branch}/${cfg.listPath}/README.md`,
    dataPackage: `${cfg.repoUrl}/tree/${cfg.branch}/packages/data`,
    feed: `${rawBase}/feed.json`,
    ics: `${rawBase}/switchlist.ics`,
    licence: "https://creativecommons.org/licenses/by/4.0/",
  };
}

/* -------------------------------------------------------------- selection */

/** @param {BreakEvent} a @param {BreakEvent} b */
function byDateProviderId(a, b) {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  if (a.provider !== b.provider) return a.provider < b.provider ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Split events into the windows the outputs use.
 * @param {BreakEvent[]} events @param {string} today @param {Config} cfg
 */
export function selectWindows(events, today, cfg) {
  const end = addMonths(today, cfg.windowMonths); // first day after the window
  const recentStart = addDays(today, -cfg.recentDays);
  const sorted = [...events].sort(byDateProviderId);
  const upcoming = sorted.filter((e) => e.date >= today && e.date < end);
  const later = sorted.filter((e) => e.date >= end);
  const recent = sorted
    .filter((e) => e.date >= recentStart && e.date < today)
    .sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : byDateProviderId(a, b)));
  const listed = sorted.filter((e) => e.date >= recentStart);
  return { today, end, lastDay: addDays(end, -1), recentStart, upcoming, later, recent, listed };
}

/**
 * Group events that share a date, provider, kind and confidence.
 * Keeps the input order.
 * @param {BreakEvent[]} events
 * @returns {Group[]}
 */
export function groupEvents(events) {
  /** @type {Map<string, Group>} */
  const map = new Map();
  for (const e of events) {
    const key = [e.date, e.provider, e.kind, e.confidence].join("|");
    let g = map.get(key);
    if (!g) {
      g = { date: e.date, provider: e.provider, kind: e.kind, confidence: e.confidence, events: [] };
      map.set(key, g);
    }
    g.events.push(e);
  }
  return [...map.values()];
}

/**
 * Pick the one headline item, from data only:
 *  1. the soonest official date in the next 30 days that Breakdate can fix
 *     (an event with migration rules), grouped by date and provider;
 *  2. else the official date and provider with the most entries in the next
 *     30 days (soonest wins a tie);
 *  3. else the soonest official date in the next 90 days.
 * @param {BreakEvent[]} events @param {string} today
 * @returns {{ date: string, provider: string, events: BreakEvent[] } | null}
 */
export function selectHeadline(events, today) {
  /** @type {Map<string, { date: string, provider: string, events: BreakEvent[] }>} */
  const groups = new Map();
  for (const e of [...events].sort(byDateProviderId)) {
    if (e.confidence !== "official") continue;
    const left = daysBetween(today, e.date);
    if (left < 0 || left > 90) continue;
    const key = `${e.date}|${e.provider}`;
    let g = groups.get(key);
    if (!g) {
      g = { date: e.date, provider: e.provider, events: [] };
      groups.set(key, g);
    }
    g.events.push(e);
  }
  const all = [...groups.values()];
  const within30 = all.filter((g) => daysBetween(today, g.date) <= 30);
  const fixable = within30.filter((g) => g.events.some((e) => e.migrationRules?.length));
  if (fixable.length) return fixable[0];
  if (within30.length) {
    return [...within30].sort((a, b) => b.events.length - a.events.length || (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))[0];
  }
  return all[0] ?? null;
}

/* ------------------------------------------------------------ model pages */

/**
 * The slug of a model page on the Breakdate site. Same rule as modelSlug in
 * apps/web/lib/public/slugs.ts: lower case, anything outside a-z, 0-9, "."
 * and "-" becomes "-", runs of "-" collapse, no "-" or "." at either end.
 */
export function modelSlug(/** @type {string} */ id) {
  return String(id)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9.-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "");
}

/**
 * Model ID to slug, for every model with a page on the Breakdate site: the
 * model IDs of model shutdowns dated on or after `since`. When two IDs share a
 * slug, the later one in ID order gets "-2", "-3" and so on, as the site does.
 * @param {BreakEvent[]} events @param {string} since
 * @returns {Map<string, string>}
 */
export function modelPageIndex(events, since) {
  /** @type {Set<string>} */
  const ids = new Set();
  for (const e of events) {
    if (e.kind !== "model-retirement" || !e.models?.length || e.date < since) continue;
    for (const id of e.models) ids.add(id);
  }
  /** @type {Set<string>} */
  const taken = new Set();
  /** @type {Map<string, string>} */
  const out = new Map();
  for (const id of [...ids].sort()) {
    const base = modelSlug(id) || "model";
    let slug = base;
    for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
    taken.add(slug);
    out.set(id, slug);
  }
  return out;
}

/**
 * A function that gives the Breakdate model page for an event: the page of
 * the first model it names. Null for other kinds of event, for events before
 * the site's cut-off, and when links are off.
 * @param {Dataset} data @param {Config} cfg
 * @returns {(e: BreakEvent) => string | null}
 */
export function modelPageFinder(data, cfg) {
  if (!cfg.modelsPath) return () => null;
  const pages = modelPageIndex(data.events, cfg.modelPagesSince);
  return (e) => {
    if (e.kind !== "model-retirement" || e.date < cfg.modelPagesSince || !e.models?.length) return null;
    const slug = pages.get(e.models[0]);
    return slug ? `${cfg.siteUrl}${cfg.modelsPath}/${slug}` : null;
  };
}

/** A link whose text is the URL without "https://". @param {string} url @returns {Seg} */
function pageLink(url) {
  return link(url.replace(/^https?:\/\//, ""), url);
}

/* ------------------------------------------------------- shared phrasing */

/** "Code that calls `a` or `b` through the OpenAI API, and fine-tunes built on them." */
export function whoIsAffected(/** @type {BreakEvent} */ e) {
  /** @type {Seg[][]} */
  const things = [...(e.models ?? []), ...(e.endpoints ?? [])].map((m) => [code(m)]);
  if (!things.length) return null;
  /** @type {Seg[]} */
  const segs = ["Code that calls ", ...joinSegs(things, "or"), ` through ${providerSurface(e.provider)}`];
  if (e.fineTunesAffected) segs.push(`, and fine-tunes built on ${things.length === 1 ? "it" : "them"}`);
  segs.push(".");
  return segs;
}

/** Replacements first, then alternatives. Null when the data has none. */
export function whereToMove(/** @type {BreakEvent} */ e) {
  /** @type {Seg[][]} */
  const parts = [];
  if (e.replacements?.length) parts.push(joinSegs(e.replacements.map((r) => [code(r)]), "or"));
  if (e.alternatives?.length) {
    parts.push(
      joinSegs(
        e.alternatives.map((a) => (a.note ? [link(a.name, a.url), ` (${stripTrailingPeriod(a.note)})`] : [link(a.name, a.url)])),
        "or",
      ),
    );
  }
  return parts.length ? joinSegs(parts, "or") : null;
}

const NO_REPLACEMENT = "None listed here. Check the source.";

/** "[title](url), checked 22 Dec 2026; ..." */
function sourceSegs(/** @type {BreakEvent} */ e) {
  return joinSegsWith(
    e.sources.map((s) => [link(s.title, s.url), `, checked ${formatDate(s.checkedOn)}`]),
    "; ",
  );
}

/** @param {Seg[][]} items @param {string} sep @returns {Seg[]} */
function joinSegsWith(items, sep) {
  /** @type {Seg[]} */
  const out = [];
  items.forEach((item, i) => {
    if (i > 0) out.push(sep);
    out.push(...item);
  });
  return out;
}

/** One "Source" link, or "Sources: 1, 2" when entries cite different pages. */
function shortSourceLinks(/** @type {BreakEvent[]} */ events) {
  const urls = [...new Set(events.map((e) => e.sources[0].url))].slice(0, 3);
  if (urls.length === 1) return [link("Source", urls[0])];
  return ["Sources: ", ...joinSegsWith(urls.map((u, i) => [link(String(i + 1), u)]), ", ")];
}

/**
 * Headline text, from data only.
 * @param {{ date: string, provider: string, events: BreakEvent[] }} h
 * @param {string} today
 * @param {(e: BreakEvent) => string | null} [pageFor] Breakdate model page for an event.
 * @returns {{ when: string, body: Seg[], short: string }}
 */
export function headlineSegs(h, today, pageFor = () => null) {
  const when = `${formatDate(h.date)}, ${daysLeftText(daysBetween(today, h.date))}.`;
  const evs = h.events;
  /** @type {Seg[]} */
  const body = [];
  let short;
  /** Events the headline names, for links to their model pages. */
  let named = evs;
  const modelEvents = evs.filter((e) => e.models?.length);
  if (evs.length === 1) {
    const e = evs[0];
    short = e.title;
    body.push(`${e.title}. ${e.summary}`);
  } else if (modelEvents.length === evs.length) {
    const names = evs.map((e) => /** @type {string[]} */ (e.models)[0]);
    const total = new Set(evs.flatMap((e) => e.models ?? [])).size;
    const label = providerLabel(h.provider);
    short =
      names.length > 4
        ? `${label} switches off ${names.slice(0, 3).join(", ")} and ${names.length - 3} more`
        : `${label} switches off ${renderText(joinSegs(names.map((n) => [n]), "and"))}`;
    const shown = names.slice(0, 6).map((n) => [code(n)]);
    const rest = names.length - shown.length;
    named = evs.slice(0, shown.length);
    body.push(`${label} switches off `);
    if (rest > 0) body.push(...joinSegsWith(shown, ", "), ` and ${rest} more`);
    else body.push(...joinSegs(shown, "and"));
    if (total > names.length) body.push(`, ${total} model IDs in all`);
    if (evs.some((e) => e.fineTunesAffected)) body.push(", and fine-tunes built on them");
    body.push(".");
    const firstReps = new Set(evs.map((e) => e.replacements?.[0] ?? ""));
    const [rep] = [...firstReps];
    if (firstReps.size === 1 && rep) body.push(" Move to ", code(rep), ".");
  } else {
    short = evs.map((e) => e.title).join("; ");
    body.push(`${short}.`);
  }
  if (modelEvents.length) {
    body.push(" ", code("npx breakdate check"), " finds the lines in your code that use them.");
    if (evs.some((e) => e.migrationRules?.length)) body.push(" ", code("npx breakdate fix"), " fixes the safe cases.");
  }
  body.push(" ", ...shortSourceLinks(evs));
  /** @type {Map<string, Seg>} url -> link, at most 6, no repeats */
  const pages = new Map();
  for (const e of named) {
    const url = pageFor(e);
    if (!url || pages.has(url) || pages.size >= 6) continue;
    pages.set(url, named.length === 1 ? pageLink(url) : link(/** @type {string[]} */ (e.models)[0], url));
  }
  if (pages.size) body.push(". What to change: ", ...joinSegs([...pages.values()].map((s) => [s]), "and"));
  return { when, body, short };
}

/* ----------------------------------------------------------------- README */

/** @param {BreakEvent} e @param {string | null} page Breakdate model page, if any. */
function readmeEntry(e, page) {
  const lines = [];
  lines.push(
    `- <a id="${htmlEscape(e.id)}"></a>${renderMd([strong(`${e.title}.`)])} ${kindLabel(e.kind)}. Confidence: ${confidenceLabel(e)}.`,
  );
  const who = whoIsAffected(e);
  if (who) {
    lines.push(`  - Who is affected: ${renderMd(who)}`);
    lines.push(`  - Details: ${renderMd([e.summary])}`);
  } else {
    lines.push(`  - Who is affected: ${renderMd([e.summary])}`);
  }
  lines.push(`  - Where to move: ${renderMd(whereToMove(e) ?? [NO_REPLACEMENT])}`);
  lines.push(`  - Source: ${renderMd(sourceSegs(e))}`);
  if (page) lines.push(`  - What to change: ${renderMd([pageLink(page)])}`);
  return lines.join("\n");
}

/** @param {BreakEvent} e @param {Seg[]} lead @param {string | null} page */
function readmeShortEntry(e, lead, page) {
  /** @type {Seg[]} */
  const segs = [...lead, `${e.title}. Confidence: ${confidenceLabel(e)}. `, "Source: ", link(e.sources[0].title, e.sources[0].url)];
  if (page) segs.push(". What to change: ", pageLink(page));
  return `- <a id="${htmlEscape(e.id)}"></a>${renderMd(segs)}`;
}

/**
 * @param {Dataset} data @param {string} today @param {Config} cfg
 */
export function renderReadme(data, today, cfg) {
  const urls = deriveUrls(cfg);
  const w = selectWindows(data.events, today, cfg);
  const headline = selectHeadline(data.events, today);
  const pageFor = modelPageFinder(data, cfg);
  const months = new Map();
  for (const e of w.upcoming) {
    const key = e.date.slice(0, 7);
    if (!months.has(key)) months.set(key, []);
    months.get(key).push(e);
  }
  const L = [];
  L.push(
    "<!-- This file is generated by scripts/generate.mjs from packages/data. Do not edit it by hand.",
    `     Generated for ${today} from data as of ${data.asOf}.`,
    "     Regenerate: node lists/switchlist/scripts/generate.mjs --today YYYY-MM-DD",
    "     Check it is up to date: node lists/switchlist/scripts/generate.mjs --check -->",
    "",
    "# The Switch List",
    "",
    "Upcoming switch-offs, price rises and free-tier cuts for AI models and developer services. By Breakdate, from Lumooo Labs.",
    "",
    renderMd([
      `AI models, APIs and developer services stop working on fixed dates. This list shows the ones we know of in the next ${cfg.windowMonths} months, ${formatRange(today, w.lastDay)}: ${plural(w.upcoming.length, "entry", "entries")}. `,
      "Each entry has the date, the days left, who is affected, where to move and a link to the source. ",
      "\"Official\" means we read the date on the vendor's own page. ",
      "\"Reported, check vendor\" means the date comes from a community list, not the vendor's own page, so check with the vendor before you rely on it.",
    ]),
    "",
  );
  if (headline) {
    const h = headlineSegs(headline, today, pageFor);
    L.push(`${renderMd([strong(`Next big date: ${h.when}`)])} ${renderMd(h.body)}`, "");
  }
  L.push(
    "## Get it weekly",
    "",
    `- ${renderMd([strong("Email:"), " one short email a week with what switches off in the next 7, 30 and 90 days. Sign up at ", link(urls.alerts.replace(/^https?:\/\//, ""), urls.alerts), "."])}`,
    `- ${renderMd([strong("Calendar:"), " subscribe to ", code(urls.ics), " in Google Calendar, Apple Calendar or Outlook. Each entry is an all-day event."])}`,
    `- ${renderMd([strong("Feed:"), " ", link("feed.json", urls.feed), " in JSON Feed 1.1 format."])}`,
    `- ${renderMd([strong("Your own code:"), " run ", code("npx breakdate check"), " in a repo to see which lines use any of these models."])}`,
    "",
    "## Contents",
    "",
  );
  for (const [key, evs] of months) {
    const label = monthLabel(`${key}-01`);
    L.push(`- [${label}](#${githubSlug(label)}): ${plural(evs.length, "entry", "entries")}`);
  }
  L.push(`- [Recently switched off](#recently-switched-off): ${plural(w.recent.length, "entry", "entries")}`);
  if (w.later.length) L.push(`- [Further out](#further-out): ${plural(w.later.length, "entry", "entries")}`);
  L.push("- [About this list](#about-this-list)", "");

  if (!w.upcoming.length) {
    L.push(`Nothing in our data switches off in the next ${cfg.windowMonths} months.`, "");
  }
  for (const [key, evs] of months) {
    L.push(`## ${monthLabel(`${key}-01`)}`, "");
    /** @type {Map<string, BreakEvent[]>} */
    const days = new Map();
    for (const e of evs) {
      if (!days.has(e.date)) days.set(e.date, []);
      /** @type {BreakEvent[]} */ (days.get(e.date)).push(e);
    }
    for (const [date, dayEvents] of days) {
      L.push(`### ${formatDate(date)}, ${daysLeftText(daysBetween(today, date))}`, "");
      for (const e of dayEvents) L.push(readmeEntry(e, pageFor(e)));
      L.push("");
    }
  }

  L.push("## Recently switched off", "");
  if (w.recent.length) {
    L.push(`These stopped working in the last ${cfg.recentDays} days, ${formatRange(w.recentStart, addDays(today, -1))}. Newest first.`, "");
    for (const e of w.recent) {
      L.push(readmeShortEntry(e, [strong(formatDate(e.date)), `, ${daysAgoText(daysBetween(e.date, today))}: `], pageFor(e)));
    }
  } else {
    L.push(`Nothing in our data switched off in the last ${cfg.recentDays} days.`);
  }
  L.push("");

  if (w.later.length) {
    L.push("## Further out", "", `Known dates from ${formatDate(w.end)} on. They are also in the calendar and the feed.`, "");
    for (const e of w.later) {
      L.push(readmeShortEntry(e, [strong(formatDate(e.date)), `, ${daysLeftText(daysBetween(today, e.date))}: `], pageFor(e)));
    }
    L.push("");
  }

  L.push(
    "## About this list",
    "",
    `- ${renderMd([strong("Data as of:"), ` ${formatDate(data.asOf)}. Days left are counted from ${formatDate(today)}.`])}`,
    `- ${renderMd([strong("Where the data comes from:"), " the Breakdate dataset in ", link("packages/data", urls.dataPackage), ". Every entry links to the page it came from and says when we read it."])}`,
    `- ${renderMd([strong("Official"), " means we read the date on the vendor's own page. ", strong("Reported, check vendor"), " means the date comes from a community list or a news story, not the vendor's own page."])}`,
    `- ${renderMd([strong("This file is generated."), " Do not edit it by hand. Change packages/data, then run ", code("node lists/switchlist/scripts/generate.mjs --today YYYY-MM-DD"), "."])}`,
    "",
    "### Add or fix an entry",
    "",
    renderMd([
      link("Open an issue", urls.issuesNew),
      " with what changes, the date, and a link to the vendor's own page that says so. We only add entries that have a source link. ",
      "A news story or a community list also works. Then the entry is marked \"reported, check vendor\" until a vendor page confirms it.",
    ]),
    "",
    "### Licence",
    "",
    renderMd([
      "The Switch List is licensed under ",
      link("CC BY 4.0", urls.licence),
      ". See ",
      link("LICENSE", "LICENSE"),
      ". You can copy, share and adapt it, also for commercial use, as long as you give credit, link to the licence and say if you made changes.",
    ]),
    "",
    renderMd([strong("Credit line:"), ` The Switch List by Breakdate (Lumooo Labs), ${urls.home}, CC BY 4.0.`]),
    "",
    renderMd(["Made by Lumooo Labs. ", link("Breakdate", urls.site), ": know your break date, fix it first."]),
    "",
  );
  return L.join("\n");
}

/* -------------------------------------------------------------- JSON Feed */

/** @param {BreakEvent} e @param {string | null} page Breakdate model page, if any. */
function itemDetailSegs(e, page) {
  /** @type {Seg[][]} */
  const lines = [];
  lines.push([`${formatDate(e.date)}: ${e.title}.`]);
  lines.push([`${kindLabel(e.kind)}. Confidence: ${confidenceLabel(e)}.`]);
  const who = whoIsAffected(e);
  if (who) {
    lines.push(["Who is affected: ", ...who]);
    lines.push([`Details: ${e.summary}`]);
  } else {
    lines.push([`Who is affected: ${e.summary}`]);
  }
  lines.push(["Where to move: ", ...(whereToMove(e) ?? [NO_REPLACEMENT])]);
  lines.push(["Source: ", ...sourceSegs(e)]);
  if (page) lines.push(["What to change: ", pageLink(page)]);
  return lines;
}

/**
 * @param {Dataset} data @param {string} today @param {Config} cfg
 */
export function renderFeed(data, today, cfg) {
  const urls = deriveUrls(cfg);
  const w = selectWindows(data.events, today, cfg);
  const pageFor = modelPageFinder(data, cfg);
  const items = w.listed.map((e) => {
    const checked = e.sources.map((s) => s.checkedOn).sort();
    const page = pageFor(e);
    const detail = itemDetailSegs(e, page);
    /** @type {Record<string, unknown>} */
    const ext = {
      about: urls.dataPackage,
      date: e.date,
      kind: e.kind,
      provider: e.provider,
      confidence: e.confidence,
      confidenceLabel: confidenceLabel(e),
    };
    if (e.noticeDate) ext.noticeDate = e.noticeDate;
    if (e.models) ext.models = e.models;
    if (e.endpoints) ext.endpoints = e.endpoints;
    if (e.replacements) ext.replacements = e.replacements;
    if (e.fineTunesAffected) ext.fineTunesAffected = true;
    if (e.alternatives) ext.alternatives = e.alternatives;
    ext.sources = e.sources;
    if (page) ext.modelPage = page;
    /** @type {Record<string, unknown>} */
    const item = {
      id: e.id,
      url: `${urls.readme}#${e.id}`,
      external_url: e.sources[0].url,
      title: `${e.title} (${formatDate(e.date)})`,
      summary: e.summary,
      content_html: detail.map((segs) => `<p>${renderHtml(segs)}</p>`).join(""),
      date_published: `${checked[0]}T00:00:00Z`,
    };
    if (checked[checked.length - 1] !== checked[0]) item.date_modified = `${checked[checked.length - 1]}T00:00:00Z`;
    item.tags = [e.kind, e.provider, e.confidence, e.date < today ? "switched-off" : "upcoming"];
    item._breakdate = ext;
    return item;
  });
  const feed = {
    version: "https://jsonfeed.org/version/1.1",
    title: "The Switch List by Breakdate",
    home_page_url: urls.home,
    feed_url: urls.feed,
    description: `Upcoming switch-offs, price rises and free-tier cuts for AI models and developer services, with a source for every date. Data as of ${formatDate(data.asOf)}.`,
    user_comment: "This feed is generated from the Breakdate dataset. Licensed CC BY 4.0. Credit: The Switch List by Breakdate (Lumooo Labs).",
    language: "en",
    authors: [{ name: "Lumooo Labs", url: urls.site }],
    items,
  };
  return JSON.stringify(feed, null, 2) + "\n";
}

/* -------------------------------------------------------------- iCalendar */

/**
 * @param {Dataset} data @param {string} today @param {Config} cfg
 */
export function renderIcs(data, today, cfg) {
  const urls = deriveUrls(cfg);
  const w = selectWindows(data.events, today, cfg);
  const pageFor = modelPageFinder(data, cfg);
  const calDesc = `Switch-offs, price rises and free-tier cuts for AI models and developer services, from the Breakdate dataset. Data as of ${formatDate(data.asOf)}. CC BY 4.0, credit The Switch List by Breakdate (Lumooo Labs).`;
  /** @type {string[]} */
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Lumooo Labs//Breakdate Switch List//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `NAME:${icsEscape("The Switch List by Breakdate")}`,
    `X-WR-CALNAME:${icsEscape("The Switch List by Breakdate")}`,
    `DESCRIPTION:${icsEscape(calDesc)}`,
    `X-WR-CALDESC:${icsEscape(calDesc)}`,
    "REFRESH-INTERVAL;VALUE=DURATION:P1D",
    "X-PUBLISHED-TTL:P1D",
  ];
  for (const e of w.listed) {
    const stamp = e.sources.map((s) => s.checkedOn).sort().at(-1) ?? data.asOf;
    const description = [
      ...itemDetailSegs(e, pageFor(e)).slice(1).map(renderText),
      "",
      `Full entry: ${urls.readme}#${e.id}`,
      "From The Switch List by Breakdate (Lumooo Labs), CC BY 4.0.",
    ].join("\n");
    lines.push(
      "BEGIN:VEVENT",
      `UID:${e.id}@${cfg.uidDomain}`,
      `DTSTAMP:${stamp.replaceAll("-", "")}T000000Z`,
      `DTSTART;VALUE=DATE:${e.date.replaceAll("-", "")}`,
      `DTEND;VALUE=DATE:${addDays(e.date, 1).replaceAll("-", "")}`,
      `SUMMARY:${icsEscape(e.title)}`,
      `DESCRIPTION:${icsEscape(description)}`,
      `URL:${e.sources[0].url}`,
      `CATEGORIES:${[kindLabel(e.kind), providerLabel(e.provider)].map(icsEscape).join(",")}`,
      `STATUS:${e.confidence === "official" ? "CONFIRMED" : "TENTATIVE"}`,
      "TRANSP:TRANSPARENT",
      "CLASS:PUBLIC",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldIcsLine).join("\r\n") + "\r\n";
}

/* ------------------------------------------------------------------ email */

const EMAIL_CAPS = { soon: 25, later: 15 };

/** @param {Group} g @param {string} today @returns {Seg[]} */
function groupLine(g, today) {
  const evs = g.events;
  /** @type {Seg[]} */
  const segs = [strong(`${formatDate(g.date)}, ${daysLeftText(daysBetween(today, g.date))}.`), " "];
  if (evs.length === 1) {
    const e = evs[0];
    segs.push(`${e.title}.`);
    if (e.replacements?.length) segs.push(" Move to ", ...joinSegs(e.replacements.map((r) => [code(r)]), "or"), ".");
  } else if (evs.every((e) => e.models?.length)) {
    const names = evs.map((e) => /** @type {string[]} */ (e.models)[0]);
    const shown = names.slice(0, 4).map((n) => [code(n)]);
    const rest = names.length - shown.length;
    segs.push(`${providerLabel(g.provider)} switches off `);
    if (rest > 0) segs.push(...joinSegsWith(shown, ", "), ` and ${rest} more models.`);
    else segs.push(...joinSegs(shown, "and"), ".");
  } else {
    segs.push(`${evs.map((e) => e.title).join("; ")}.`);
  }
  if (g.confidence === "tracker") segs.push(" Reported, check vendor.");
  segs.push(" ", ...shortSourceLinks(evs));
  return segs;
}

/** @param {BreakEvent} e @param {string} today @param {string | null} page @returns {Seg[]} */
function urgentLine(e, today, page) {
  /** @type {Seg[]} */
  const segs = [strong(`${formatDate(e.date)}, ${daysLeftText(daysBetween(today, e.date))}.`), ` ${e.title}. ${e.summary}`];
  const move = whereToMove(e);
  if (move) segs.push(" Where to move: ", ...move, ".");
  if (e.confidence === "tracker") segs.push(" Reported, check vendor.");
  segs.push(" ", ...shortSourceLinks([e]));
  if (page) segs.push(". What to change: ", pageLink(page));
  return segs;
}

/**
 * Build the weekly email once, then render it as Markdown and HTML.
 * @param {Dataset} data @param {string} today @param {Config} cfg
 */
export function buildEmail(data, today, cfg) {
  const urls = deriveUrls(cfg);
  const upcoming = [...data.events].sort(byDateProviderId).filter((e) => e.date >= today);
  const inRange = (/** @type {number} */ lo, /** @type {number} */ hi) =>
    upcoming.filter((e) => {
      const d = daysBetween(today, e.date);
      return d >= lo && d <= hi;
    });
  const soon = inRange(0, 7);
  const month = inRange(8, 30);
  const quarter = inRange(31, 90);
  const n30 = soon.length + month.length;
  const headline = selectHeadline(data.events, today);
  const pageFor = modelPageFinder(data, cfg);
  const h = headline ? headlineSegs(headline, today, pageFor) : null;

  const subject = n30
    ? `The Switch List, week of ${formatDate(today)}: ${plural(n30, "change", "changes")} in the next 30 days`
    : `The Switch List, week of ${formatDate(today)}: nothing switches off in the next 30 days`;
  const preheader = headline && h
    ? `Next big date: ${h.when} ${h.short}.`
    : "Nothing official switches off in the next 90 days that we know of.";

  /** @param {Group[]} groups @param {number} cap @param {number} total */
  const capped = (groups, cap, total) => {
    const shown = groups.slice(0, cap);
    const shownCount = shown.reduce((n, g) => n + g.events.length, 0);
    const more = total - shownCount;
    return {
      items: shown.map((g) => groupLine(g, today)),
      more: more > 0 ? [`And ${plural(more, "more entry", "more entries")}. `, link("See the full list", urls.home), "."] : null,
    };
  };
  const monthPart = capped(groupEvents(month), EMAIL_CAPS.soon, month.length);
  const quarterPart = capped(groupEvents(quarter), EMAIL_CAPS.later, quarter.length);

  return {
    subject,
    preheader,
    weekOf: today,
    asOf: data.asOf,
    title: "The Switch List",
    intro: [`Week of ${formatDate(today)}. What switches off soon in AI models and developer services. Days left are counted from ${formatDate(today)}. Data as of ${formatDate(data.asOf)}.`],
    headline: h ? [strong(h.when), " ", ...h.body] : ["Nothing official switches off in the next 90 days that we know of."],
    sections: [
      {
        heading: `Next 7 days: ${plural(soon.length, "entry", "entries")}`,
        items: soon.map((e) => urgentLine(e, today, pageFor(e))),
        more: null,
        empty: "Nothing switches off in the next 7 days.",
      },
      {
        heading: `In 8 to 30 days: ${plural(month.length, "entry", "entries")}`,
        ...monthPart,
        empty: "Nothing switches off from day 8 to day 30.",
      },
      {
        heading: `In 31 to 90 days: ${plural(quarter.length, "entry", "entries")}`,
        ...quarterPart,
        empty: "Nothing switches off from day 31 to day 90.",
      },
    ],
    more: [
      ["Full list with sources: ", link(urls.home.replace(/^https?:\/\//, ""), urls.home)],
      ["Calendar you can subscribe to: ", link("switchlist.ics", urls.ics)],
      ["Check your own code: run ", code("npx breakdate check"), " in your repo."],
    ],
    footer: [
      ["You get this email because you signed up for the weekly Switch List at ", link(urls.alerts.replace(/^https?:\/\//, ""), urls.alerts), ". ", link("Unsubscribe", "{{unsubscribe_url}}"), "."],
      ["Lumooo Labs, {{postal_address}}. The Switch List is licensed ", link("CC BY 4.0", urls.licence), "."],
    ],
  };
}

/** @param {ReturnType<typeof buildEmail>} m */
export function renderEmailMd(m) {
  const L = [
    "---",
    `subject: ${JSON.stringify(m.subject)}`,
    `preheader: ${JSON.stringify(m.preheader)}`,
    `week_of: ${JSON.stringify(m.weekOf)}`,
    `data_as_of: ${JSON.stringify(m.asOf)}`,
    "---",
    "",
    `# ${m.title}`,
    "",
    renderMd(m.intro),
    "",
    "## Headline",
    "",
    renderMd(m.headline),
    "",
  ];
  for (const s of m.sections) {
    L.push(`## ${s.heading}`, "");
    if (!s.items.length) L.push(s.empty);
    for (const item of s.items) L.push(`- ${renderMd(item)}`);
    if (s.more) L.push(`- ${renderMd(s.more)}`);
    L.push("");
  }
  L.push("## More", "");
  for (const line of m.more) L.push(`- ${renderMd(line)}`);
  L.push("", "---", "");
  for (const line of m.footer) L.push(renderMd(line), "");
  return L.join("\n");
}

/** @param {ReturnType<typeof buildEmail>} m */
export function renderEmailHtml(m) {
  const r = (/** @type {Seg[]} */ segs) => renderHtml(segs, { email: true });
  const h2 = 'style="font-size:19px;line-height:1.3;margin:28px 0 10px;"';
  const p = 'style="margin:0 0 14px;"';
  const ul = 'style="margin:0 0 14px;padding:0 0 0 20px;"';
  const li = 'style="margin:0 0 10px;"';
  const small = 'style="margin:0 0 10px;font-size:14px;line-height:1.5;color:#555555;"';
  const H = [
    "<!DOCTYPE html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="color-scheme" content="light">',
    '<meta name="supported-color-schemes" content="light">',
    `<title>${htmlEscape(m.subject)}</title>`,
    "</head>",
    '<body style="margin:0;padding:0;background:#ffffff;color:#111111;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;font-size:16px;line-height:1.55;">',
    `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${htmlEscape(m.preheader)}</div>`,
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#ffffff;">',
    '<tr><td align="center" style="padding:20px 16px;">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;">',
    '<tr><td align="left" style="font-size:16px;line-height:1.55;color:#111111;">',
    `<h1 style="font-size:24px;line-height:1.25;margin:0 0 8px;">${htmlEscape(m.title)}</h1>`,
    `<p ${small}>${r(m.intro)}</p>`,
    `<h2 ${h2}>Headline</h2>`,
    `<p ${p}>${r(m.headline)}</p>`,
  ];
  for (const s of m.sections) {
    H.push(`<h2 ${h2}>${htmlEscape(s.heading)}</h2>`);
    if (!s.items.length) {
      H.push(`<p ${p}>${htmlEscape(s.empty)}</p>`);
      continue;
    }
    H.push(`<ul ${ul}>`);
    for (const item of s.items) H.push(`<li ${li}>${r(item)}</li>`);
    if (s.more) H.push(`<li ${li}>${r(s.more)}</li>`);
    H.push("</ul>");
  }
  H.push(`<h2 ${h2}>More</h2>`, `<ul ${ul}>`);
  for (const line of m.more) H.push(`<li ${li}>${r(line)}</li>`);
  H.push("</ul>", '<hr style="border:0;border-top:1px solid #dddddd;margin:28px 0 16px;">');
  for (const line of m.footer) H.push(`<p ${small}>${r(line)}</p>`);
  H.push("</td></tr>", "</table>", "</td></tr>", "</table>", "</body>", "</html>", "");
  return H.join("\n");
}

/* ------------------------------------------------------------------- main */

/**
 * Build every output in memory.
 * @param {{ data: Dataset, today: string, config: Config }} input
 * @returns {Record<string, string>}
 */
export function generate({ data, today, config }) {
  if (!isIsoDate(today)) throw new Error(`--today must be an ISO date (YYYY-MM-DD), got: ${today}`);
  const email = buildEmail(data, today, config);
  return {
    "README.md": renderReadme(data, today, config),
    "feed.json": renderFeed(data, today, config),
    "switchlist.ics": renderIcs(data, today, config),
    "email/weekly.md": renderEmailMd(email),
    "email/weekly.html": renderEmailHtml(email),
  };
}

/**
 * The day the files in `outDir` were generated for: the "Generated for" line
 * at the top of README.md, else week_of in email/weekly.md. Null if neither
 * says.
 * @param {string} outDir
 * @returns {string | null}
 */
export function readGeneratedFor(outDir) {
  const readme = join(outDir, "README.md");
  if (existsSync(readme)) {
    const m = /^ {5}Generated for (\d{4}-\d{2}-\d{2}) /m.exec(readFileSync(readme, "utf8").slice(0, 2000));
    if (m && isIsoDate(m[1])) return m[1];
  }
  const email = join(outDir, "email/weekly.md");
  if (existsSync(email)) {
    const m = /^week_of: "(\d{4}-\d{2}-\d{2})"$/m.exec(readFileSync(email, "utf8").slice(0, 2000));
    if (m && isIsoDate(m[1])) return m[1];
  }
  return null;
}

const HELP = `Usage: node lists/switchlist/scripts/generate.mjs [options]

  --today YYYY-MM-DD   Day to count from (default: today's UTC date, or with
                       --check, the day the files were generated for)
  --out DIR            Output folder (default: lists/switchlist)
  --data FILE          Dataset (default: packages/data/dist/events.json)
  --config FILE        Config (default: lists/switchlist/config.json)
  --site-url URL       Override siteUrl (also env BREAKDATE_SITE_URL)
  --check              Do not write. Exit 1 if any output file is out of date,
                       for example after packages/data changed.
  --help               Show this help.
`;

/** @param {string[]} argv */
export function main(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      today: { type: "string" },
      out: { type: "string" },
      data: { type: "string" },
      config: { type: "string" },
      "site-url": { type: "string" },
      check: { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
    strict: true,
  });
  if (values.help) {
    process.stdout.write(HELP);
    return 0;
  }
  const outDir = values.out ? resolve(values.out) : LIST_DIR;
  let today = values.today;
  if (today === undefined && values.check) {
    const committed = readGeneratedFor(outDir);
    if (!committed) throw new Error(`Cannot tell which day the files in ${outDir} were generated for. Pass --today YYYY-MM-DD.`);
    today = committed;
  }
  today ??= new Date().toISOString().slice(0, 10);
  if (!isIsoDate(today)) throw new Error(`--today must be an ISO date (YYYY-MM-DD), got: ${today}`);
  const config = loadConfig(
    { siteUrl: values["site-url"] ?? process.env.BREAKDATE_SITE_URL },
    values.config ? resolve(values.config) : DEFAULT_CONFIG_PATH,
  );
  const data = loadData(values.data ? resolve(values.data) : DEFAULT_DATA_PATH);
  const files = generate({ data, today, config });

  if (values.check) {
    const stale = Object.entries(files)
      .filter(([rel, content]) => {
        const p = join(outDir, rel);
        return !existsSync(p) || readFileSync(p, "utf8") !== content;
      })
      .map(([rel]) => rel);
    if (stale.length) {
      process.stderr.write(
        `switchlist: out of date for ${today}: ${stale.join(", ")}\n` +
          `switchlist: regenerate with: node lists/switchlist/scripts/generate.mjs --today ${today}\n`,
      );
      return 1;
    }
    process.stdout.write(`switchlist: all ${Object.keys(files).length} files are up to date for ${today}\n`);
    return 0;
  }

  for (const [rel, content] of Object.entries(files)) {
    const p = join(outDir, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, content);
  }
  const w = selectWindows(data.events, today, config);
  process.stdout.write(
    `switchlist: wrote ${Object.keys(files).length} files to ${outDir} for ${today} (data as of ${data.asOf}): ` +
      `${w.upcoming.length} upcoming in ${config.windowMonths} months, ${w.recent.length} recent, ${w.later.length} later\n`,
  );
  return 0;
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : "";
if (invokedPath === import.meta.url) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`switchlist: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  }
}
