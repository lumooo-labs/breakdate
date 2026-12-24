// Turn a repository tarball (GitHub's codeload .tar.gz) into text files for @breakdate/core.
// Owner: web-scaffold. Used by the web checker and the dashboard scanner.
//
// Safety rules:
// - Nothing touches the filesystem. Everything happens in memory.
// - Limits on compressed size, uncompressed size (gzip bombs stop at the limit), file count,
//   per-file size and path length. Breaking a size or count limit throws RepoArchiveError.
// - Links (symbolic and hard) are never followed or read. Devices and FIFOs are skipped.
// - Paths that are absolute, contain "..", backslashes or control characters are skipped, not "fixed".
// - Binary files (a NUL byte, invalid UTF-8, or a binary extension) and vendored folders are skipped.
//
// Why not nanotar's parseTar: it ignores the ustar "prefix" field, which git archive (and so
// GitHub) uses for paths of 101 to 256 characters. On a real GitHub tarball (openai/openai-python,
// 22 Dec 2026) 38 of 3,280 entries were stored that way and would have been mis-named and dropped.
import { gunzip } from "node:zlib";
import { promisify } from "node:util";
import { DEFAULT_IGNORES, LOCKFILES, type VirtualFile } from "@breakdate/core";

const gunzipAsync = promisify(gunzip);
const MB = 1024 * 1024;
const BLOCK = 512;

export interface ExtractLimits {
  /** Largest download accepted, in bytes. Default 50 MB. */
  maxCompressedBytes: number;
  /** Largest archive after gunzip, in bytes. Default 200 MB. Stops gzip bombs. */
  maxUncompressedBytes: number;
  /** Most regular files in the archive (counted before filtering). Default 20,000. */
  maxFiles: number;
  /** Larger files are skipped (not an error). Default 1 MB. */
  maxFileBytes: number;
  /** Longer paths are skipped. Default 1,024 characters. */
  maxPathLength: number;
}

export const DEFAULT_EXTRACT_LIMITS: Readonly<ExtractLimits> = Object.freeze({
  maxCompressedBytes: 50 * MB,
  maxUncompressedBytes: 200 * MB,
  maxFiles: 20_000,
  maxFileBytes: 1 * MB,
  maxPathLength: 1024,
});

export interface ExtractOptions extends Partial<ExtractLimits> {
  /** Drop the single top folder GitHub puts in tarballs ("owner-repo-sha/"). Default true. */
  stripTopFolder?: boolean;
}

export type ArchiveInput = Uint8Array | ArrayBuffer | ReadableStream<Uint8Array> | AsyncIterable<Uint8Array>;

export type RepoArchiveErrorCode = "too-large" | "too-many-files" | "bad-archive";

export class RepoArchiveError extends Error {
  constructor(
    public readonly code: RepoArchiveErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "RepoArchiveError";
  }
}

export interface SkippedCounts {
  /** NUL byte, invalid UTF-8 or a binary file extension. */
  binary: number;
  /** Larger than maxFileBytes. */
  tooLarge: number;
  /** In a vendored or build folder (node_modules, dist, .git ...) or a lockfile. */
  ignored: number;
  /** Symbolic or hard links. Never followed. */
  links: number;
  /** Absolute, "..", backslash, control characters or too long. */
  badPath: number;
  /** Not inside the top folder. */
  outsideRoot: number;
  /** Same path seen again; the first one wins. */
  duplicate: number;
  /** Devices, FIFOs and other special entries. */
  other: number;
}

export interface ExtractResult {
  files: VirtualFile[];
  /** Regular files in the archive, before filtering. */
  totalFiles: number;
  skipped: SkippedCounts;
  /** The folder that was stripped, e.g. "openai-openai-python-2bdd5f6". */
  topFolder: string | null;
  /** Commit SHA from the pax global header that git archive writes (GitHub tarballs have it). */
  commitSha: string | null;
  compressedBytes: number;
  uncompressedBytes: number;
}

// "env" is left to @breakdate/core, which skips it only when it looks like a virtualenv.
const IGNORED_DIRS = new Set(DEFAULT_IGNORES.filter((d) => d !== "env"));
const LOCKFILE_NAMES = new Set(LOCKFILES);
const BINARY_EXT = new Set(
  (
    "png jpg jpeg gif webp avif heic ico icns cur bmp tif tiff psd ai sketch fig svg eps pdf " +
    "zip gz tgz bz2 xz zst 7z rar tar lz lzma br jar war ear apk aab ipa dmg iso deb rpm msi " +
    "class so dll dylib exe bin o a lib obj pyc pyo wasm node lockb map " +
    "woff woff2 ttf otf eot mp3 mp4 m4a m4v aac mov avi mkv wav flac ogg oga opus webm mid midi " +
    "doc docx xls xlsx ppt pptx key numbers pages odt ods odp " +
    "sqlite sqlite3 db mdb parquet avro orc feather arrow npy npz pkl pickle h5 hdf5 " +
    "pt pth onnx safetensors ckpt tflite mlmodel gguf glb fbx blend"
  ).split(" "),
);

const ascii = (bytes: Uint8Array) => {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return s;
};
const utf8 = new TextDecoder("utf-8");

/** Bytes up to the first NUL, as UTF-8. */
function cstring(bytes: Uint8Array): string {
  const end = bytes.indexOf(0);
  return utf8.decode(end === -1 ? bytes : bytes.subarray(0, end));
}

function parseOctal(header: Uint8Array, offset: number, length: number): number {
  const field = header.subarray(offset, offset + length);
  if ((field[0] ?? 0) & 0x80) throw new RepoArchiveError("bad-archive", "The archive uses base-256 sizes.");
  const text = ascii(field).replace(/[\0 ]+$/g, "").replace(/^[\0 ]+/g, "");
  if (text === "") return 0;
  if (!/^[0-7]+$/.test(text)) throw new RepoArchiveError("bad-archive", "The archive has a malformed header.");
  return parseInt(text, 8);
}

function checksumOk(header: Uint8Array): boolean {
  const stored = parseOctal(header, 148, 8);
  let unsigned = 0;
  let signed = 0;
  for (let i = 0; i < BLOCK; i++) {
    const b = i >= 148 && i < 156 ? 0x20 : header[i]!;
    unsigned += b;
    signed += b > 127 ? b - 256 : b;
  }
  return stored === unsigned || stored === signed;
}

function isZeroBlock(block: Uint8Array): boolean {
  for (const b of block) if (b !== 0) return false;
  return true;
}

function parsePax(data: Uint8Array): Record<string, string> {
  const out: Record<string, string> = {};
  let i = 0;
  while (i < data.length && data[i] !== 0) {
    const space = data.indexOf(0x20, i);
    if (space === -1) throw new RepoArchiveError("bad-archive", "The archive has a malformed pax header.");
    const len = Number.parseInt(ascii(data.subarray(i, space)), 10);
    if (!Number.isInteger(len) || len <= space - i || i + len > data.length) {
      throw new RepoArchiveError("bad-archive", "The archive has a malformed pax header.");
    }
    const record = utf8.decode(data.subarray(space + 1, i + len - 1));
    const eq = record.indexOf("=");
    if (eq > 0) out[record.slice(0, eq)] = record.slice(eq + 1);
    i += len;
  }
  return out;
}

interface TarEntry {
  name: string;
  type: string;
  size: number;
  data: Uint8Array;
}

/** Walk a tar archive in memory. Handles ustar prefix, pax ("x", "g") and GNU long names ("L", "K"). */
function* walkTar(buf: Uint8Array, global: Record<string, string>): Generator<TarEntry> {
  let off = 0;
  let pax: Record<string, string> | null = null;
  let longName: string | null = null;
  while (off + BLOCK <= buf.length) {
    const header = buf.subarray(off, off + BLOCK);
    if (isZeroBlock(header)) return;
    if (!checksumOk(header)) throw new RepoArchiveError("bad-archive", "The archive has a bad header checksum.");
    const type = header[156] === 0 ? "0" : String.fromCharCode(header[156]!);
    const size = parseOctal(header, 124, 12);
    const start = off + BLOCK;
    const end = start + size;
    if (end > buf.length) throw new RepoArchiveError("bad-archive", "The archive is truncated.");
    off = start + Math.ceil(size / BLOCK) * BLOCK;
    const data = buf.subarray(start, end);
    if (type === "x") {
      pax = parsePax(data);
      continue;
    }
    if (type === "g") {
      Object.assign(global, parsePax(data));
      continue;
    }
    if (type === "L") {
      longName = cstring(data);
      continue;
    }
    if (type === "K") continue; // long link target: links are skipped anyway
    let name = cstring(header.subarray(0, 100));
    // POSIX ustar ("ustar\0") keeps the first part of long paths in the prefix field. GNU ("ustar  ") does not.
    if (ascii(header.subarray(257, 263)) === "ustar\0") {
      const prefix = cstring(header.subarray(345, 500));
      if (prefix) name = `${prefix}/${name}`;
    }
    if (longName !== null) name = longName;
    if (pax?.path !== undefined) name = pax.path;
    pax = null;
    longName = null;
    yield { name, type, size, data };
  }
}

/** Split a path into segments, or null if it is unsafe. Never resolves "..": it rejects it. */
function safeSegments(raw: string): string[] | null {
  // eslint-disable-next-line no-control-regex
  if (raw.length === 0 || /[\u0000-\u001f\u007f\ufffd\\]/.test(raw)) return null;
  let p = raw;
  while (p.startsWith("./")) p = p.slice(2);
  if (p.startsWith("/") || /^[a-zA-Z]:/.test(p)) return null;
  const segs = p.split("/").filter((s) => s !== "" && s !== ".");
  if (segs.length === 0 || segs.includes("..")) return null;
  return segs;
}

function isReadableStream(x: unknown): x is ReadableStream<Uint8Array> {
  return typeof (x as ReadableStream | undefined)?.getReader === "function";
}

const tooLarge = (what: string) => new RepoArchiveError("too-large", `The repository is too large to check (${what}).`);

async function readInput(input: ArchiveInput, max: number): Promise<Uint8Array> {
  const bytes = input instanceof ArrayBuffer ? new Uint8Array(input) : input;
  if (bytes instanceof Uint8Array) {
    if (bytes.byteLength > max) throw tooLarge("download size");
    return bytes;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  const add = (chunk: Uint8Array) => {
    total += chunk.byteLength;
    if (total > max) throw tooLarge("download size");
    chunks.push(chunk);
  };
  if (isReadableStream(bytes)) {
    const reader = bytes.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        add(value);
      }
    } catch (err) {
      await reader.cancel().catch(() => {});
      throw err;
    }
  } else {
    for await (const chunk of bytes) add(chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk));
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

async function decompress(bytes: Uint8Array, max: number): Promise<Uint8Array> {
  const gzipped = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  if (!gzipped) {
    if (bytes.byteLength > max) throw tooLarge("unpacked size");
    return bytes;
  }
  try {
    return await gunzipAsync(bytes, { maxOutputLength: max });
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === "ERR_BUFFER_TOO_LARGE" || err instanceof RangeError) throw tooLarge("unpacked size");
    throw new RepoArchiveError("bad-archive", "The download is not a valid gzip file.");
  }
}

/** Full result with counts. See extractTextFiles() for just the files. */
export async function extractRepoArchive(input: ArchiveInput, options: ExtractOptions = {}): Promise<ExtractResult> {
  const { stripTopFolder = true, ...given } = options;
  const limits: ExtractLimits = { ...DEFAULT_EXTRACT_LIMITS, ...given };
  const compressed = await readInput(input, limits.maxCompressedBytes);
  const tar = await decompress(compressed, limits.maxUncompressedBytes);

  const skipped: SkippedCounts = { binary: 0, tooLarge: 0, ignored: 0, links: 0, badPath: 0, outsideRoot: 0, duplicate: 0, other: 0 };
  const files: VirtualFile[] = [];
  const seen = new Set<string>();
  const global: Record<string, string> = {};
  const strict = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let topFolder: string | null = null;
  let totalFiles = 0;
  let first = true;

  for (const entry of walkTar(tar, global)) {
    const isFile = entry.type === "0" || entry.type === "7";
    const isDir = entry.type === "5";
    if (isFile) {
      totalFiles++;
      if (totalFiles > limits.maxFiles) {
        throw new RepoArchiveError("too-many-files", `The repository has more than ${limits.maxFiles} files.`);
      }
    }
    const segs = safeSegments(entry.name);
    if (stripTopFolder && first && segs) {
      first = false;
      if (!isDir && segs.length < 2) throw new RepoArchiveError("bad-archive", "Expected one top folder in the archive.");
      topFolder = segs[0]!;
    }
    if (isDir) continue;
    if (entry.type === "1" || entry.type === "2") {
      skipped.links++;
      continue;
    }
    if (!isFile) {
      skipped.other++;
      continue;
    }
    if (!segs) {
      skipped.badPath++;
      continue;
    }
    let rel = segs;
    if (stripTopFolder) {
      if (segs[0] !== topFolder || segs.length < 2) {
        skipped.outsideRoot++;
        continue;
      }
      rel = segs.slice(1);
    }
    const path = rel.join("/");
    if (path.length > limits.maxPathLength) {
      skipped.badPath++;
      continue;
    }
    const base = rel[rel.length - 1]!;
    if (rel.slice(0, -1).some((d) => IGNORED_DIRS.has(d)) || LOCKFILE_NAMES.has(base)) {
      skipped.ignored++;
      continue;
    }
    const dot = base.lastIndexOf(".");
    if (dot > 0 && BINARY_EXT.has(base.slice(dot + 1).toLowerCase())) {
      skipped.binary++;
      continue;
    }
    if (entry.size > limits.maxFileBytes) {
      skipped.tooLarge++;
      continue;
    }
    if (seen.has(path)) {
      skipped.duplicate++;
      continue;
    }
    if (entry.data.indexOf(0) !== -1) {
      skipped.binary++;
      continue;
    }
    let content: string;
    try {
      content = strict.decode(entry.data);
    } catch {
      skipped.binary++;
      continue;
    }
    seen.add(path);
    files.push({ path, content });
  }

  const comment = global.comment?.trim().toLowerCase() ?? "";
  return {
    files,
    totalFiles,
    skipped,
    topFolder,
    commitSha: /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(comment) ? comment : null,
    compressedBytes: compressed.byteLength,
    uncompressedBytes: tar.byteLength,
  };
}

/**
 * Text files from a repository tarball (.tar.gz bytes or a stream), paths relative to the repo root.
 * Throws RepoArchiveError("too-large" | "too-many-files" | "bad-archive").
 */
export async function extractTextFiles(input: ArchiveInput, options: ExtractOptions = {}): Promise<VirtualFile[]> {
  return (await extractRepoArchive(input, options)).files;
}
