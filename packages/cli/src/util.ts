// Small helpers shared by the commands.
import { formatDate } from "@breakdate/core";
import { UsageError } from "./config.js";

export function plural(n: number, one: string, many?: string): string {
  return `${n.toLocaleString("en-US")} ${n === 1 ? one : (many ?? one + "s")}`;
}

/** Today's date in the local time zone, as YYYY-MM-DD. */
export function localIsoDate(now: Date): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Validate a --today value: a real calendar date written as YYYY-MM-DD. */
export function parseIsoDate(raw: string, flag: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]) - 1;
    const d = Number(m[3]);
    const t = new Date(Date.UTC(y, mo, d));
    if (t.getUTCFullYear() === y && t.getUTCMonth() === mo && t.getUTCDate() === d) return raw.trim();
  }
  throw new UsageError(`${flag} needs a date written as YYYY-MM-DD, like 2027-01-14. Got "${raw}".`);
}

/** "90d", "90", "12w" -> days. Throws a UsageError on anything else. */
export function parseDays(raw: string, flag: string): number {
  const m = /^(\d{1,6})\s*(d|days?|w|weeks?)?$/i.exec(raw.trim());
  if (!m) throw new UsageError(`${flag} needs a number of days, like 90d or 90. Got "${raw}".`);
  const unit = (m[2] ?? "d").toLowerCase();
  const n = Number(m[1]) * (unit.startsWith("w") ? 7 : 1);
  if (n > 36500) throw new UsageError(`${flag} is too large: ${raw}. Use 36500 days or less.`);
  return n;
}

/** "in 23 days", "today", "3 days ago" */
export function relativeDays(daysLeft: number): string {
  if (daysLeft === 0) return "today";
  if (daysLeft > 0) return `in ${plural(daysLeft, "day")}`;
  return `${plural(-daysLeft, "day")} ago`;
}

/** "23 days left", "today", "3 days ago" */
export function daysLeftText(daysLeft: number): string {
  if (daysLeft === 0) return "today";
  if (daysLeft > 0) return `${plural(daysLeft, "day")} left`;
  return `${plural(-daysLeft, "day")} ago`;
}

export { formatDate };

const PROVIDER_NAMES: Record<string, string> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  google: "Google",
  "google-vertex": "Vertex AI",
  "google-cloud": "Google Cloud",
  mistral: "Mistral",
  "aws-bedrock": "Amazon Bedrock",
  aws: "AWS",
  "azure-openai": "Azure OpenAI",
  cohere: "Cohere",
  github: "GitHub",
  cloudflare: "Cloudflare",
  netlify: "Netlify",
  heroku: "Heroku",
  firebase: "Firebase",
  stripe: "Stripe",
  twilio: "Twilio",
  atlassian: "Atlassian",
  auth0: "Auth0",
  circleci: "CircleCI",
  railway: "Railway",
  "val-town": "Val Town",
  "lemon-squeezy": "Lemon Squeezy",
  reddit: "Reddit",
  sourcegraph: "Sourcegraph",
  pipedream: "Pipedream",
  leancloud: "LeanCloud",
  dashscope: "DashScope",
  abliteration: "Abliteration",
  gadget: "Gadget",
  instant: "Instant",
};

/** Display name for a provider slug. Unknown slugs become title case: "val-town" -> "Val Town". */
export function providerName(slug: string): string {
  const known = PROVIDER_NAMES[slug];
  if (known) return known;
  return slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join(" ");
}

/** True when an event title already starts with the provider's name, as in "OpenAI shuts down gpt-4o". */
export function titleNamesProvider(title: string, provider: string): boolean {
  const t = title.replace(/^Reported:\s*/i, "").toLowerCase();
  const name = providerName(provider).toLowerCase();
  return t === name || t.startsWith(name + " ");
}

export function confidenceLabel(c: "official" | "tracker"): string {
  return c === "official" ? "official" : "reported, check vendor";
}

/** Pad to a width, counting UTF-16 units (all our padded text is ASCII or close to it). */
export function pad(s: string, width: number): string {
  return s.length >= width ? s : s + " ".repeat(width - s.length);
}

/** Edit distance, for "did you mean" hints. */
export function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0]!;
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j]!;
      dp[j] = Math.min(dp[j]! + 1, dp[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length]!;
}

export function closest(word: string, options: readonly string[]): string | undefined {
  let best: string | undefined;
  let bestD = Infinity;
  for (const o of options) {
    const d = editDistance(word, o);
    if (d < bestD) {
      bestD = d;
      best = o;
    }
  }
  return best !== undefined && bestD <= Math.max(1, Math.floor(word.length / 3)) ? best : undefined;
}
