// Collect the files to scan from disk: `git ls-files` when the folder is in a git work tree, else a walk.
// The rules match the CLI's collector (packages/cli/src/files.ts) so the CLI and the action report the same
// lines: same file list, binary files found by extension or a NUL byte before any size check, same size rules
// (read up to 4 MiB, skip text over 1,048,576 characters as core does),
// byte order marks dropped, bytes that are not UTF-8 read as U+FFFD (model IDs are ASCII), symlinks never
// followed, and the same caps on file count and total bytes. Core does the final skip checks.
import { spawnSync } from "node:child_process";
import { closeSync, existsSync, lstatSync, openSync, readdirSync, readFileSync, readSync } from "node:fs";
import { join, resolve } from "node:path";
import { DEFAULT_IGNORES, LOCKFILES, binaryExtension, classifyPath, matchesIgnore, readWithoutDocs, readOrder } from "@breakdate/core";
import type { VirtualFile } from "@breakdate/core";

export interface CollectOptions {
  includeDocs: boolean;
  /** Paths to skip (the ignore input), relative to the scanned folder. */
  ignore?: string[];
  /** Stop after this many files are read. */
  maxFiles?: number;
  /** Stop after this many bytes are read in total. */
  maxTotalBytes?: number;
  /** Files larger than this are skipped without reading. */
  maxFileBytes?: number;
}

export interface Collected {
  files: VirtualFile[];
  /** Files seen but not scanned (ignored folder or pattern, lockfile, docs, binary, too large, over a cap). */
  skipped: number;
  /** Of skipped: binary files (by extension or a NUL byte), whatever their size. */
  binary: number;
  /** Of skipped: text files too large to scan. */
  tooLarge: number;
  method: "git" | "walk";
  /** True when a cap stopped the read early, so the scan is partial. */
  truncated: boolean;
}

export const LIMITS = {
  maxFiles: 100_000,
  maxTotalBytes: 256 * 1024 * 1024,
  // Core skips files over 1,048,576 characters. UTF-8 can use more bytes than characters, so read up to 4 MiB.
  maxFileBytes: 4 * 1024 * 1024,
} as const;

/** The scanner skips text over this many characters (core's limit, and the CLI's MAX_FILE_CHARS). */
export const MAX_FILE_CHARS = 1024 * 1024;

/** Bytes checked for a NUL byte to spot binary files (same as the CLI). */
const SNIFF_BYTES = 8000;

// "env" is skipped by core only at the root or when it looks like a virtualenv, so it is not pruned here.
const PRUNE = new Set(DEFAULT_IGNORES.filter((d) => d !== "env"));
const LOCKS = new Set(LOCKFILES);

/** True when a folder segment of this POSIX path is one core always skips. */
export function inIgnoredDir(path: string): boolean {
  const segs = path.split("/");
  for (let i = 0; i < segs.length - 1; i++) {
    const s = segs[i]!;
    if (PRUNE.has(s)) return true;
    if (i === 0 && s === "env") return true;
  }
  return false;
}

const gitEnv = (): NodeJS.ProcessEnv => ({ ...process.env, GIT_OPTIONAL_LOCKS: "0" });

/** Top folder of the git work tree that holds `dir`, or null outside a work tree or without git. */
export function gitTopLevel(dir: string): string | null {
  try {
    const r = spawnSync("git", ["-C", dir, "rev-parse", "--show-toplevel"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      env: gitEnv(),
      windowsHide: true,
    });
    const top = r.status === 0 ? r.stdout.trim() : "";
    return top ? resolve(top) : null;
  } catch {
    return null;
  }
}

/** Paths from `git ls-files`, relative to `root`, or null when git is missing or `root` is not in a work tree. */
export function gitFiles(root: string): string[] | null {
  let res;
  try {
    res = spawnSync("git", ["-C", root, "ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
      maxBuffer: 512 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
      env: gitEnv(),
      windowsHide: true,
    });
  } catch {
    return null;
  }
  if (res.error || res.status !== 0 || !res.stdout) return null;
  const out = res.stdout.toString("utf8").split("\0").filter((p) => p.length > 0);
  return [...new Set(out)];
}

/** Every regular file under `root`, relative POSIX paths, sorted. Symlinks are not followed. */
export function walkFiles(root: string): string[] {
  const out: string[] = [];
  const visit = (abs: string, rel: string, depth: number) => {
    let entries;
    try {
      entries = readdirSync(abs, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (PRUNE.has(e.name)) continue;
        // A folder named env is a virtualenv at the root, or anywhere it holds pyvenv.cfg (as in the CLI).
        if (e.name === "env" && (depth === 0 || existsSync(join(abs, e.name, "pyvenv.cfg")))) continue;
        visit(join(abs, e.name), childRel, depth + 1);
      } else if (e.isFile()) {
        out.push(childRel);
      }
    }
  };
  visit(root, "", 0);
  return out;
}

/** True when the first SNIFF_BYTES bytes hold a NUL byte. False when the file cannot be read. */
function startsWithNul(abs: string): boolean {
  let fd: number | undefined;
  try {
    fd = openSync(abs, "r");
    const head = Buffer.alloc(SNIFF_BYTES);
    const n = readSync(fd, head, 0, SNIFF_BYTES, 0);
    return head.subarray(0, n).includes(0);
  } catch {
    return false;
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // The answer is already decided.
      }
    }
  }
}

const utf8 = new TextDecoder("utf-8");

/**
 * File text as the CLI reads it. TextDecoder drops a leading byte order mark, so columns on line 1 match the
 * CLI and the editor (Buffer.toString keeps it). Bytes that are not UTF-8 become U+FFFD.
 */
export function decodeText(buf: Uint8Array): string {
  return utf8.decode(buf);
}

/** Read the files to scan under `root`. */
export function collectFiles(root: string, opts: CollectOptions): Collected {
  const maxFiles = opts.maxFiles ?? LIMITS.maxFiles;
  const maxTotal = opts.maxTotalBytes ?? LIMITS.maxTotalBytes;
  const maxFile = opts.maxFileBytes ?? LIMITS.maxFileBytes;
  const ignore = opts.ignore ?? [];
  // An empty list from git (the folder is ignored, or nothing is added yet) falls back to a walk.
  const listed = gitFiles(root);
  const fromGit = listed && listed.length > 0 ? listed : null;
  const method: Collected["method"] = fromGit ? "git" : "walk";
  // Code before data, so a cap never leaves the code unread. The list goes back to path order below.
  const paths = readOrder((fromGit ?? walkFiles(root)).map((p) => p.replace(/\\/g, "/")).sort());
  const files: VirtualFile[] = [];
  let skipped = 0;
  let binary = 0;
  let tooLarge = 0;
  let total = 0;
  let truncated = false;
  for (let i = 0; i < paths.length; i++) {
    const rel = paths[i]!;
    const base = rel.slice(rel.lastIndexOf("/") + 1);
    if (
      inIgnoredDir(rel) ||
      ignore.some((p) => matchesIgnore(rel, p)) ||
      LOCKS.has(base) ||
      (!opts.includeDocs && classifyPath(rel) === "docs" && !readWithoutDocs(rel))
    ) {
      skipped++;
      continue;
    }
    const abs = join(root, rel);
    let size: number;
    try {
      // lstat: a symlink in the repo may point outside it, so it is never read.
      const st = lstatSync(abs);
      // Symlinks, submodules and files deleted since the last commit are not counted (as in the CLI).
      if (!st.isFile()) continue;
      size = st.size;
    } catch {
      continue;
    }
    // Binary before size, as in the CLI: a large image, video, pdf or model file is binary, not text too large
    // to scan. A binary extension is skipped without reading; core would skip it anyway.
    if (binaryExtension(rel) || (size > maxFile && startsWithNul(abs))) {
      skipped++;
      binary++;
      continue;
    }
    if (size > maxFile) {
      skipped++;
      tooLarge++;
      continue;
    }
    let buf: Buffer;
    try {
      buf = readFileSync(abs);
    } catch {
      skipped++;
      continue;
    }
    if (buf.length > maxFile) {
      skipped++;
      tooLarge++;
      continue;
    }
    // A NUL byte anywhere marks a binary file (core skips those too).
    if (buf.includes(0)) {
      skipped++;
      binary++;
      continue;
    }
    const content = decodeText(buf);
    if (content.length > MAX_FILE_CHARS) {
      skipped++;
      tooLarge++;
      continue;
    }
    // The caps are checked after a file is read, as in the CLI, so both stop at the same file.
    if (files.length >= maxFiles || total + buf.length > maxTotal) {
      truncated = true;
      skipped += paths.length - i;
      break;
    }
    total += buf.length;
    files.push({ path: rel, content });
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { files, skipped, binary, tooLarge, method, truncated };
}
