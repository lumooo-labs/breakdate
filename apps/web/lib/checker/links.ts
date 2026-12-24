// Links to GitHub and safe display of text that came from a repo. Owner: web-checker.
// File paths, matched text and diffs come from other people's repos: treat them as untrusted.
// React escapes text; these helpers make sure URLs stay on github.com and that invisible or
// direction-changing characters are shown, not obeyed.
import { isValidName, isValidOwner } from "./repo-name";

const SHA = /^[0-9a-f]{40}$/;

function repoBase(fullName: string): string | null {
  const [owner, name, extra] = fullName.split("/");
  if (extra !== undefined || !owner || !name || !isValidOwner(owner) || !isValidName(name)) return null;
  return `https://github.com/${owner}/${name}`;
}

export function githubRepoUrl(fullName: string): string | null {
  return repoBase(fullName);
}

export function githubCommitUrl(fullName: string, sha: string): string | null {
  const base = repoBase(fullName);
  return base && SHA.test(sha) ? `${base}/tree/${sha}` : null;
}

/** https://github.com/OWNER/REPO/blob/SHA/PATH#L12. Every path segment is percent-encoded. */
export function githubBlobUrl(fullName: string, sha: string, path: string, line?: number): string | null {
  const base = repoBase(fullName);
  if (!base || !SHA.test(sha) || typeof path !== "string" || path.length === 0 || path.length > 2048) return null;
  const segs = path.split("/");
  if (segs.some((s) => s === "" || s === "." || s === "..")) return null;
  const anchor = line !== undefined && Number.isInteger(line) && line > 0 ? `#L${line}` : "";
  return `${base}/blob/${sha}/${segs.map(encodeURIComponent).join("/")}${anchor}`;
}

/** Only plain https links from our own data and rules are rendered as links. */
export function safeExternalUrl(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && !u.username && !u.password ? u.toString() : null;
  } catch {
    return null;
  }
}

// Bidirectional controls, zero-width characters, the BOM inside text, and other invisible format
// characters ("Trojan Source"). Shown as <U+202E> so a path cannot pretend to be another path.
// eslint-disable-next-line no-misleading-character-class
const INVISIBLE = /[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff\ufff9-\ufffb]/g;

export function visibleText(text: string): string {
  return text.replace(INVISIBLE, (c) => `<U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}>`);
}
