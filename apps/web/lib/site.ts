// Site name, links and prices: one place, used everywhere. Owner: web-scaffold.
// Safe in client components: it reads only NEXT_PUBLIC_SITE_URL (inlined at build time).
// Prices also appear in Stripe, README.md and docs/faq.md. Change them everywhere at once.

const DEFAULT_SITE_URL = "https://breakdate.dev";
const DEV_SITE_URL = "http://localhost:3000";

export const SITE = {
  name: "Breakdate",
  tagline: "Know your break date. Fix it first.",
  description:
    "Breakdate finds the lines in your code that break when AI models and dev services shut down, and fixes the safe cases.",
  maker: "Lumooo Labs",
  githubOrg: "lumooo-labs",
  repo: "lumooo-labs/breakdate",
  repoUrl: "https://github.com/lumooo-labs/breakdate",
  docsUrl: "https://github.com/lumooo-labs/breakdate#readme",
  issuesUrl: "https://github.com/lumooo-labs/breakdate/issues",
  discussionsUrl: "https://github.com/lumooo-labs/breakdate/discussions",
  actionRepo: "lumooo-labs/breakdate-action",
  actionUrl: "https://github.com/lumooo-labs/breakdate-action",
  npmPackage: "breakdate",
  npmUrl: "https://www.npmjs.com/package/breakdate",
  cliCommand: "npx breakdate check",
  skillUrl: "https://github.com/lumooo-labs/breakdate/tree/main/skill",
  switchlistUrl: "https://github.com/lumooo-labs/breakdate/tree/main/lists/switchlist",
  licensingUrl: "https://github.com/lumooo-labs/breakdate/blob/main/LICENSING.md",
  licences: {
    packages: "MIT",
    web: "AGPL-3.0-only",
    switchlist: "CC BY 4.0",
  },
} as const;

/**
 * Public base URL with no trailing slash. NEXT_PUBLIC_SITE_URL if set, else
 * http://localhost:3000 under `next dev`, else https://breakdate.dev.
 */
export function siteUrl(): string {
  const raw = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (raw && /^https?:\/\/[^\s/]+/i.test(raw)) return raw.replace(/\/+$/, "");
  return process.env.NODE_ENV === "development" ? DEV_SITE_URL : DEFAULT_SITE_URL;
}

/** Absolute URL for a path on this site. `absoluteUrl("/check")` -> "https://breakdate.dev/check". */
export function absoluteUrl(path = "/"): string {
  return siteUrl() + (path.startsWith("/") ? path : `/${path}`);
}

/**
 * A path on this site for a Location header: "/signin?error=state". Relative on purpose. Behind a
 * proxy (Railway, Docker) Next builds req.url from the server's own address, so
 * a redirect built from it sends people to https://localhost:3000. Anything that would leave the
 * site becomes "/".
 */
export function localPath(path: string): string {
  const base = "https://x.invalid";
  try {
    const url = new URL(path, base);
    if (url.origin !== base) return "/";
    // "//evil.example" as a pathname would be read as another host.
    return url.pathname.replace(/^\/{2,}/, "/") + url.search + url.hash;
  } catch {
    return "/";
  }
}

export type PlanId = "free" | "care" | "agency" | "fixnow";

export interface Plan {
  id: PlanId;
  name: string;
  /** Whole US dollars. */
  priceUsd: number;
  interval: "month" | "once" | null;
  /** Most projects (repos) the dashboard watches on this plan. */
  projects: number;
  privateRepos: boolean;
  clientReports: "none" | "branded" | "white-label";
  /** Fix-now only: how long the pass lasts. */
  days?: number;
  summary: string;
  features: readonly string[];
}

export const PLANS: Readonly<Record<PlanId, Plan>> = {
  free: {
    id: "free",
    name: "Free",
    priceUsd: 0,
    interval: null,
    projects: 3,
    privateRepos: false,
    clientReports: "none",
    summary: "Everything open source, plus a dashboard for up to 3 public repos.",
    features: [
      "CLI, GitHub Action and agent skill",
      "Web checker for public repos",
      "Badge and calendar",
      "Email alerts for public repos",
      "Dashboard with up to 3 public repos",
      "Fix pull requests",
    ],
  },
  care: {
    id: "care",
    name: "Care",
    priceUsd: 29,
    interval: "month",
    projects: 10,
    privateRepos: true,
    clientReports: "branded",
    summary: "For freelancers who look after client apps.",
    features: ["10 projects, private repos included", "Client reports with Breakdate branding", "Everything in Free"],
  },
  agency: {
    id: "agency",
    name: "Agency",
    priceUsd: 79,
    interval: "month",
    projects: 50,
    privateRepos: true,
    clientReports: "white-label",
    summary: "For small agencies with many client apps.",
    features: ["50 projects, private repos included", "White-label client reports", "Everything in Free"],
  },
  fixnow: {
    id: "fixnow",
    name: "Fix-now",
    priceUsd: 19,
    interval: "once",
    projects: 1,
    privateRepos: true,
    clientReports: "none",
    days: 30,
    summary: "One private repo, one time.",
    features: ["One private repo", "A pull request for the lines Breakdate can change safely, and written steps for the rest", "Access for 30 days"],
  },
};

/** The first 50 Care customers pay $19 a month for life. */
export const FOUNDING = {
  plan: "care" as const,
  priceUsd: 19,
  interval: "month" as const,
  seats: 50,
  forLife: true,
};

/** Licence-keys reservation : $5, refunded on request. */
export const RESERVATION = {
  priceUsd: 5,
  refundable: true,
};

/** "$29", "$0". Whole dollars only. */
export function formatUsd(amount: number): string {
  return `$${Math.round(amount)}`;
}

/** "$29/month", "$19 once", "Free". */
export function formatPlanPrice(plan: Plan): string {
  if (plan.priceUsd === 0) return "Free";
  if (plan.interval === "month") return `${formatUsd(plan.priceUsd)}/month`;
  return `${formatUsd(plan.priceUsd)} once`;
}
