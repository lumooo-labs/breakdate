// Collect the files to scan. Inside a git repo we ask git which files exist (tracked plus untracked,
// minus ignored). Elsewhere we walk the tree. Either way we never follow symlinks and never read
// vendored folders, binary files or files the scanner would skip as too large.
//
// The rules match the GitHub Action's collector (packages/action/src/collect.ts), so the CLI and the
// Action find the same lines in the same checkout: same file list, same size rule, same caps, and files
// that are not valid UTF-8 are still scanned (the fixer never writes them).
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { binaryExtension, classifyPath, DEFAULT_IGNORES, LOCKFILES, matchesIgnore, readOrder, readWithoutDocs } from "@breakdate/core";
import { UsageError } from "./config.js";

/** Largest file read from disk: 4 MiB. Text over MAX_FILE_CHARS is then skipped, as the scanner does. */
export const MAX_FILE_BYTES = 4 * 1024 * 1024;
/** The scanner skips files over 1,048,576 characters (about 1 MB of text). Same limit as core. */
export const MAX_FILE_CHARS = 1024 * 1024;
/** Lockfiles are read up to this size, only so the fixer can see the installed openai SDK version. */
export const MAX_LOCKFILE_BYTES = 16 * 1024 * 1024;
/** Caps for very large trees, the same as the Action's. Past either one the scan is partial and says so. */
export const LIMITS = { maxFiles: 100_000, maxTotalBytes: 256 * 1024 * 1024 } as const;
/** Bytes checked for a NUL byte to spot binary files. */
const SNIFF_BYTES = 8000;
/** At most this many skipped files are named in the report. */
const MAX_NAMED = 200;

const LOCK_SET = new Set(LOCKFILES);
/**
 * Folders never read. "env" is left to core: it is skipped at the root or when it looks like a
 * virtualenv, because projects also keep source in folders named env.
 */
const SKIP_DIRS = new Set(DEFAULT_IGNORES.filter((d) => d !== "env"));

export type SkipReason = "ignored" | "docs" | "binary" | "too-large" | "not-utf8" | "not-a-file" | "unreadable" | "over-limit";

export interface LoadedFile {
  /** POSIX path relative to the scan root. */
  path: string;
  abs: string;
  /** Text without the byte order mark. Line endings untouched. Invalid UTF-8 bytes become U+FFFD. */
  content: string;
  bom: boolean;
  /** False when the bytes are not valid UTF-8. Such files are scanned but never written. */
  utf8: boolean;
  /** File mode bits (permissions), kept when we write. */
  mode: number;
  /** Size on disk in bytes. */
  bytes: number;
  /** sha256 of the bytes on disk when read, to refuse writes if the file changed since. */
  hash: string;
}

export interface Collected {
  /** Absolute folder that paths are relative to. */
  rootDir: string;
  /** How the list was made. */
  source: "git" | "walk" | "file";
  files: LoadedFile[];
  skipped: number;
  skippedBy: Partial<Record<SkipReason, number>>;
  /** Files that may hold code but were not read: too large, unreadable, or (for the fixer) not UTF-8. */
  notScanned: { path: string; reason: SkipReason }[];
  /** True when LIMITS stopped the read early, so the scan is partial. */
  truncated: boolean;
}

export interface CollectOptions {
  /** User --ignore patterns. */
  ignore?: string[];
  /**
   * Read Markdown and text files too. Otherwise they are skipped without reading, as the scanner would, except
   * the ones it still needs (requirements.txt, constraints.txt, runtime.txt).
   */
  includeDocs?: boolean;
  /** Also read lockfiles (up to 16 MB) so the fixer can check the openai SDK version. */
  lockfiles?: boolean;
  /** Skip files that are not valid UTF-8 instead of reading them with replacement characters. The fixer sets this. */
  strictUtf8?: boolean;
  /** Override LIMITS, for tests. */
  limits?: { maxFiles?: number; maxTotalBytes?: number };
}

export function sha256(buf: Uint8Array): string {
  return createHash("sha256").update(buf).digest("hex");
}

function toPosix(p: string): string {
  return p.split(path.sep).join("/");
}

/** True if a path sits inside a folder we never read. */
function inSkippedDir(rel: string): boolean {
  const segs = rel.split("/");
  for (let i = 0; i < segs.length - 1; i++) if (SKIP_DIRS.has(segs[i]!)) return true;
  return false;
}

function gitEnv(): NodeJS.ProcessEnv {
  return { ...process.env, GIT_OPTIONAL_LOCKS: "0" };
}

/** git ls-files from `dir`, or null when git is missing or `dir` is not in a work tree. */
export function gitListFiles(dir: string): string[] | null {
  let r;
  try {
    r = spawnSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
      cwd: dir,
      encoding: "buffer",
      maxBuffer: 512 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
      env: gitEnv(),
      windowsHide: true,
    });
  } catch {
    return null;
  }
  if (r.error || r.status !== 0 || !r.stdout) return null;
  const out = r.stdout.toString("utf8");
  const seen = new Set<string>();
  for (const p of out.split("\0")) if (p) seen.add(p);
  return [...seen].sort();
}

/** Top folder of the git work tree that holds `dir`, or null outside a work tree or without git. */
export function gitTopLevel(dir: string): string | null {
  try {
    const r = spawnSync("git", ["rev-parse", "--show-toplevel"], {
      cwd: dir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      env: gitEnv(),
      windowsHide: true,
    });
    const top = r.status === 0 ? r.stdout.trim() : "";
    return top ? path.resolve(top) : null;
  } catch {
    return null;
  }
}

function walk(root: string): string[] {
  const out: string[] = [];
  const visit = (dir: string, rel: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name)) continue;
        if (e.name === "env" && (!rel || fs.existsSync(path.join(dir, e.name, "pyvenv.cfg")))) continue;
        visit(path.join(dir, e.name), childRel);
      } else if (e.isFile()) {
        out.push(childRel);
      }
    }
  };
  visit(root, "");
  return out;
}

const utf8Strict = new TextDecoder("utf-8", { fatal: true });
const utf8Loose = new TextDecoder("utf-8");

/** True when the first SNIFF_BYTES bytes hold a NUL byte. False when the file cannot be read. */
function startsWithNul(abs: string): boolean {
  let fd: number | undefined;
  try {
    fd = fs.openSync(abs, "r");
    const head = Buffer.alloc(SNIFF_BYTES);
    const n = fs.readSync(fd, head, 0, SNIFF_BYTES, 0);
    return head.subarray(0, n).includes(0);
  } catch {
    return false;
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // Nothing to do: the answer is already decided.
      }
    }
  }
}

/** Read one file, or say why it is skipped. */
export function loadFile(abs: string, rel: string, opts: { lockfiles?: boolean; strictUtf8?: boolean }): LoadedFile | SkipReason {
  let st: fs.Stats;
  try {
    st = fs.lstatSync(abs);
  } catch {
    return "not-a-file";
  }
  if (!st.isFile()) return "not-a-file";
  const isLock = LOCK_SET.has(path.posix.basename(rel));
  if (isLock && !opts.lockfiles) return "ignored";
  // Binary checks come before every size check. A large binary file (images, media, pdf, archives, model
  // weights) is not text that was left unchecked, so it must never be named in "Not scanned, check by hand".
  // A binary extension is skipped without reading; core would skip it anyway.
  if (!isLock && binaryExtension(rel)) return "binary";
  const limit = isLock ? MAX_LOCKFILE_BYTES : MAX_FILE_BYTES;
  if (st.size > limit) return !isLock && startsWithNul(abs) ? "binary" : "too-large";
  let buf: Buffer;
  try {
    buf = fs.readFileSync(abs);
  } catch {
    return "unreadable";
  }
  if (buf.length > limit) return "too-large";
  // A NUL byte anywhere marks a binary file. Core also skips any file with a NUL byte, so this changes
  // only the reason given, never what is scanned.
  if (buf.includes(0)) return "binary";
  const bom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
  // TextDecoder drops a leading byte order mark; we remember it in `bom` and put it back on write.
  let content: string;
  let utf8 = true;
  try {
    content = utf8Strict.decode(buf);
  } catch {
    if (opts.strictUtf8) return "not-utf8";
    // Model IDs are ASCII, so a file in another encoding can still be scanned. It is never written.
    content = utf8Loose.decode(buf);
    utf8 = false;
  }
  if (!isLock && content.length > MAX_FILE_CHARS) return "too-large";
  return { path: rel, abs, content, bom, utf8, mode: st.mode & 0o7777, bytes: buf.length, hash: sha256(buf) };
}

/** Reasons worth naming in the report: the file may hold code that was not checked. */
const NAMED_REASONS = new Set<SkipReason>(["too-large", "not-utf8", "unreadable"]);

/**
 * Collect files under `target` (a folder or one file). Paths come back relative to the folder,
 * POSIX style, sorted.
 */
export function collectFiles(target: string, opts: CollectOptions = {}): Collected {
  let st: fs.Stats;
  try {
    st = fs.statSync(target);
  } catch {
    throw new UsageError(`No such file or folder: ${target}`);
  }
  const skippedBy: Partial<Record<SkipReason, number>> = {};
  const notScanned: Collected["notScanned"] = [];
  const skip = (r: SkipReason, rel: string) => {
    skippedBy[r] = (skippedBy[r] ?? 0) + 1;
    if (NAMED_REASONS.has(r) && notScanned.length < MAX_NAMED) notScanned.push({ path: rel, reason: r });
  };
  const ignore = opts.ignore ?? [];
  const load = { lockfiles: opts.lockfiles, strictUtf8: opts.strictUtf8 };

  if (st.isFile()) {
    const rootDir = path.dirname(path.resolve(target));
    const rel = path.basename(target);
    const f = loadFile(path.resolve(target), rel, { ...load, lockfiles: true });
    const files: LoadedFile[] = [];
    if (typeof f === "string") skip(f, rel);
    else files.push(f);
    return { rootDir, source: "file", files, skipped: files.length ? 0 : 1, skippedBy, notScanned, truncated: false };
  }
  if (!st.isDirectory()) throw new UsageError(`Not a file or folder: ${target}`);

  const maxFiles = opts.limits?.maxFiles ?? LIMITS.maxFiles;
  const maxTotal = opts.limits?.maxTotalBytes ?? LIMITS.maxTotalBytes;
  const rootDir = path.resolve(target);
  let source: Collected["source"] = "git";
  let rels = gitListFiles(rootDir);
  // An empty list from git (the folder is ignored, or nothing is added yet) falls back to a walk.
  if (rels === null || rels.length === 0) {
    source = "walk";
    rels = walk(rootDir);
  }
  // Code before data, so a cap never leaves the code unread. The list goes back to path order below.
  rels = readOrder(rels.map(toPosix));
  const files: LoadedFile[] = [];
  let total = 0;
  let truncated = false;
  for (let i = 0; i < rels.length; i++) {
    const posix = rels[i]!;
    if (inSkippedDir(posix) || ignore.some((p) => matchesIgnore(posix, p))) {
      skip("ignored", posix);
      continue;
    }
    if (!opts.includeDocs && classifyPath(posix) === "docs" && !readWithoutDocs(posix)) {
      skip("docs", posix);
      continue;
    }
    const f = loadFile(path.join(rootDir, rels[i]!), posix, load);
    if (typeof f === "string") {
      // Gitlinks (submodules) and files deleted since the last commit are not files: not worth counting.
      if (f !== "not-a-file") skip(f, posix);
      continue;
    }
    if (files.length >= maxFiles || total + f.bytes > maxTotal) {
      truncated = true;
      skippedBy["over-limit"] = rels.length - i;
      break;
    }
    total += f.bytes;
    files.push(f);
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const skipped = Object.values(skippedBy).reduce((a, b) => a + (b ?? 0), 0);
  return { rootDir, source, files, skipped, skippedBy, notScanned, truncated };
}

/**
 * Path prefix that turns a root-relative path into one relative to the working directory,
 * so printed locations are clickable. "" when the root is the working directory. The absolute path
 * when that is shorter than the relative one.
 */
export function displayPrefix(cwd: string, rootDir: string): string {
  const rel = path.relative(cwd, rootDir);
  if (!rel) return "";
  const abs = toPosix(rootDir).replace(/\/?$/, "/");
  if (path.isAbsolute(rel)) return abs;
  const relPosix = toPosix(rel) + "/";
  // A folder far away reads better as an absolute path than as a long run of "../".
  return relPosix.startsWith("../") && abs.length < relPosix.length ? abs : relPosix;
}

/**
 * Folder that SARIF locations are relative to: the git work tree top (what code scanning expects),
 * else GITHUB_WORKSPACE when the scan root is inside it, else the scan root.
 */
export function sarifBaseDir(rootDir: string, env: Record<string, string | undefined>): string {
  const top = gitTopLevel(rootDir);
  if (top) return top;
  const ws = env.GITHUB_WORKSPACE?.trim();
  if (ws) {
    const rel = path.relative(realpath(ws), realpath(rootDir));
    if (!rel.startsWith("..") && !path.isAbsolute(rel)) return path.resolve(ws);
  }
  return rootDir;
}

/** realpath that never throws. */
export function realpath(p: string): string {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

/** POSIX path of `file` (relative to rootDir) relative to baseDir. Falls back to `file` if it would leave baseDir. */
export function relativeTo(baseDir: string, rootDir: string, file: string): string {
  const rel = toPosix(path.relative(realpath(baseDir), path.join(realpath(rootDir), file)));
  return !rel || rel.startsWith("../") || rel === ".." || path.isAbsolute(rel) ? file : rel;
}
