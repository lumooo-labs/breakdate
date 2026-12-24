// Strict parsing of GitHub repository names for the public checker. Owner: web-checker.
// Safe in client and server code: no imports, no side effects.
//
// Accepted: "owner/name", "github.com/owner/name", "https://github.com/owner/name[/...]",
// "git@github.com:owner/name.git". Everything else is rejected, not "fixed".

export interface RepoRef {
  owner: string;
  name: string;
  /** "owner/name" as given (case kept). */
  fullName: string;
  /** Lowercase "owner/name". GitHub names are case-insensitive. */
  key: string;
}

/** 1 to 39 letters, digits or hyphens. */
export const OWNER_PATTERN = /^[A-Za-z0-9-]{1,39}$/;
/** 1 to 100 letters, digits, dots, underscores or hyphens. */
export const NAME_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;
/** Longest input we look at. */
export const MAX_REPO_INPUT = 300;

export function isValidOwner(owner: string): boolean {
  return OWNER_PATTERN.test(owner);
}

/** "." and ".." (and other all-dot names) are refused: they change the meaning of a URL path. */
export function isValidName(name: string): boolean {
  return NAME_PATTERN.test(name) && !/^\.+$/.test(name);
}

function ref(owner: string, rawName: string): RepoRef | null {
  // Clone URLs end in ".git"; the repo itself is the part before it.
  const name = rawName.toLowerCase().endsWith(".git") ? rawName.slice(0, -4) : rawName;
  if (!isValidOwner(owner) || !isValidName(name)) return null;
  const fullName = `${owner}/${name}`;
  return { owner, name, fullName, key: fullName.toLowerCase() };
}

const GITHUB_HOSTS = new Set(["github.com", "www.github.com"]);

/**
 * Parse what someone pasted into the checker. Returns null for anything that is not clearly a
 * public GitHub repository reference.
 */
export function parseRepoInput(input: unknown): RepoRef | null {
  if (typeof input !== "string") return null;
  const text = input.trim();
  if (text.length === 0 || text.length > MAX_REPO_INPUT) return null;
  // No whitespace or control characters anywhere inside.
  // eslint-disable-next-line no-control-regex
  if (/[\s\u0000-\u001f\u007f]/.test(text)) return null;

  // git@github.com:owner/name(.git)
  const ssh = /^git@github\.com:([^/]+)\/([^/]+?)\/?$/i.exec(text);
  if (ssh) return ref(ssh[1]!, ssh[2]!);

  // Plain "owner/name"
  const plain = /^([^/:?#@]+)\/([^/:?#@]+)\/?$/.exec(text);
  if (plain && !/^(www\.)?github\.com$/i.test(plain[1]!)) return ref(plain[1]!, plain[2]!);

  // A URL, with or without the scheme.
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password || url.port) return null;
  if (!GITHUB_HOSTS.has(url.hostname.toLowerCase())) return null;
  const segs = url.pathname.split("/").filter(Boolean);
  if (segs.length < 2) return null;
  let owner: string;
  let name: string;
  try {
    owner = decodeURIComponent(segs[0]!);
    name = decodeURIComponent(segs[1]!);
  } catch {
    return null;
  }
  return ref(owner, name);
}

/**
 * Validate the two path segments of /check/[owner]/[repo] and /badge/[owner]/[repo].
 * Next.js hands params over URL-decoded; a stray percent sign is decoded once more at most.
 */
export function parseRepoParams(owner: unknown, name: unknown): RepoRef | null {
  if (typeof owner !== "string" || typeof name !== "string") return null;
  const dec = (s: string): string | null => {
    if (!s.includes("%")) return s;
    try {
      return decodeURIComponent(s);
    } catch {
      return null;
    }
  };
  const o = dec(owner);
  const n = dec(name);
  if (o === null || n === null) return null;
  if (!isValidOwner(o) || !isValidName(n)) return null;
  const fullName = `${o}/${n}`;
  return { owner: o, name: n, fullName, key: fullName.toLowerCase() };
}

/** "/check/owner/name". Inputs must already be valid. */
export function checkPath(fullName: string): string {
  return `/check/${fullName}`;
}

/** "/badge/owner/name.svg". Inputs must already be valid. */
export function badgePath(fullName: string): string {
  return `/badge/${fullName}.svg`;
}
