// breakdate badge: print a Markdown badge for the repo's README. No network.
import { spawnSync } from "node:child_process";
import * as path from "node:path";
import { parseArgs, positionalsAtMost, str, flag, type OptSpec } from "../args.js";
import { normalizeSiteUrl, siteUrl, UsageError } from "../config.js";
import type { Ctx } from "../context.js";

export const BADGE_OPTS: OptSpec[] = [
  { name: "repo", type: "string", example: "like --repo owner/name" },
  { name: "site", type: "string", example: "like --site https://breakdate.dev" },
];

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO = /^[A-Za-z0-9._-]{1,100}$/;

export function validRepo(owner: string, repo: string): boolean {
  return OWNER.test(owner) && REPO.test(repo) && repo !== "." && repo !== "..";
}

/** owner/repo from a GitHub remote URL (https, ssh or scp style), or undefined for anything else. */
export function parseGitHubRemote(url: string): { owner: string; repo: string } | undefined {
  const u = url.trim();
  let m =
    /^(?:git\+)?(?:https?|ssh|git):\/\/(?:[^@/]+@)?(?:www\.)?github\.com(?::\d+)?\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(u) ??
    /^(?:[^@\s]+@)?github\.com:\/?([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(u);
  if (!m) return undefined;
  const owner = m[1]!;
  const repo = m[2]!;
  return validRepo(owner, repo) ? { owner, repo } : undefined;
}

function git(dir: string, args: string[]): string | undefined {
  try {
    const r = spawnSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    return r.status === 0 ? r.stdout.trim() : undefined;
  } catch {
    return undefined;
  }
}

/** The GitHub repo for a folder: the "origin" remote, else the first GitHub remote. */
export function detectRepo(dir: string): { owner: string; repo: string } | undefined {
  const origin = git(dir, ["remote", "get-url", "origin"]);
  const fromOrigin = origin ? parseGitHubRemote(origin) : undefined;
  if (fromOrigin) return fromOrigin;
  const remotes = git(dir, ["remote"])?.split(/\r?\n/).filter(Boolean) ?? [];
  for (const r of remotes) {
    const url = git(dir, ["remote", "get-url", r]);
    const parsed = url ? parseGitHubRemote(url) : undefined;
    if (parsed) return parsed;
  }
  return undefined;
}

export function badgeMarkdown(site: string, owner: string, repo: string): string {
  const o = encodeURIComponent(owner);
  const r = encodeURIComponent(repo);
  return `[![Breakdate](${site}/badge/${o}/${r}.svg)](${site}/check/${o}/${r})`;
}

export async function badgeCommand(ctx: Ctx, argv: string[]): Promise<number> {
  const p = parseArgs(argv, BADGE_OPTS, "badge");
  positionalsAtMost(p, 1, "badge");
  const siteRaw = str(p, "site");
  const site = siteRaw !== undefined ? normalizeSiteUrl(siteRaw, "--site") : siteUrl(ctx.env);
  let repo: { owner: string; repo: string } | undefined;
  const given = str(p, "repo");
  if (given !== undefined) {
    const m = /^([^/\s]+)\/([^/\s]+?)(?:\.git)?$/.exec(given.trim()) ?? undefined;
    repo = m ? { owner: m[1]!, repo: m[2]! } : undefined;
    if (!repo || !validRepo(repo.owner, repo.repo)) throw new UsageError(`--repo needs owner/name, like --repo lumooo-labs/breakdate. Got "${given}".`);
  } else {
    const dir = path.resolve(ctx.cwd, p.positionals[0] ?? ".");
    repo = detectRepo(dir);
    if (!repo) {
      throw new UsageError("Could not find a GitHub remote for this folder. Pass the repo by hand: breakdate badge --repo owner/name");
    }
  }
  ctx.stdout.write(badgeMarkdown(site, repo.owner, repo.repo) + "\n");
  if (!flag(p, "quiet") && ctx.stderr.isTTY) {
    ctx.stderr.write(`Paste this into the README of ${repo.owner}/${repo.repo}. The badge shows the next break date for the public repo.\n`);
  }
  return 0;
}
