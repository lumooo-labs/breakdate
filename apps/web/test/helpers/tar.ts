// Build tar and .tar.gz archives in memory for tests. Owner: web-scaffold.
// Writes real ustar headers, so tests can make links, long paths, pax headers and broken archives.
//
//   const tgz = githubTarball({ "src/chat.py": 'client.chat.completions.create(model="gpt-4o")' });
//   const files = await extractTextFiles(tgz);
import { gzipSync } from "node:zlib";

export type TarType = "0" | "1" | "2" | "3" | "5" | "6" | "7" | "x" | "g" | "L";

export interface TarEntrySpec {
  /** Goes in the 100-byte name field as is (truncated to 100 bytes). */
  name: string;
  type?: TarType;
  data?: string | Uint8Array;
  linkname?: string;
  /** ustar prefix field (155 bytes). */
  prefix?: string;
  /** Emit a pax "x" header with these records before this entry. */
  pax?: Record<string, string>;
  /** Write this size instead of the real one (for corrupt-archive tests). */
  fakeSize?: number;
  /** Corrupt the checksum. */
  badChecksum?: boolean;
  /** "gnu" writes the GNU magic "ustar  " (no prefix field). Default "ustar". */
  magic?: "ustar" | "gnu";
}

const enc = new TextEncoder();
const bytesOf = (d: string | Uint8Array | undefined) => (d === undefined ? new Uint8Array(0) : typeof d === "string" ? enc.encode(d) : d);

function writeStr(h: Uint8Array, s: string, off: number, len: number) {
  h.set(enc.encode(s).subarray(0, len), off);
}
function writeOctal(h: Uint8Array, n: number, off: number, len: number) {
  writeStr(h, n.toString(8).padStart(len - 1, "0") + "\0", off, len);
}

function header(e: TarEntrySpec, size: number): Uint8Array {
  const h = new Uint8Array(512);
  writeStr(h, e.name, 0, 100);
  writeOctal(h, 0o644, 100, 8);
  writeOctal(h, 1000, 108, 8);
  writeOctal(h, 1000, 116, 8);
  writeOctal(h, e.fakeSize ?? size, 124, 12);
  writeOctal(h, 1_700_000_000, 136, 12);
  h[156] = (e.type ?? "0").charCodeAt(0);
  if (e.linkname) writeStr(h, e.linkname, 157, 100);
  if (e.magic === "gnu") writeStr(h, "ustar  \0", 257, 8);
  else {
    writeStr(h, "ustar\0", 257, 6);
    writeStr(h, "00", 263, 2);
  }
  if (e.prefix) writeStr(h, e.prefix, 345, 155);
  h.fill(0x20, 148, 156);
  let sum = 0;
  for (const b of h) sum += b;
  if (e.badChecksum) sum += 7;
  writeStr(h, sum.toString(8).padStart(6, "0") + "\0 ", 148, 8);
  return h;
}

/** One pax record: "<len> key=value\n", where len counts the whole record in bytes. */
export function paxRecord(key: string, value: string): string {
  const body = ` ${key}=${value}\n`;
  const bodyLen = enc.encode(body).length;
  let len = bodyLen + 1;
  while (String(len).length + bodyLen !== len) len = String(len).length + bodyLen;
  return `${len}${body}`;
}

/** Raw tar bytes (not gzipped), ending with two zero blocks. */
export function buildTar(entries: TarEntrySpec[]): Uint8Array {
  const parts: Uint8Array[] = [];
  const push = (e: TarEntrySpec) => {
    const data = bytesOf(e.data);
    parts.push(header(e, data.length));
    parts.push(data);
    const pad = (512 - (data.length % 512)) % 512;
    if (pad) parts.push(new Uint8Array(pad));
  };
  for (const e of entries) {
    if (e.pax) {
      const body = Object.entries(e.pax)
        .map(([k, v]) => paxRecord(k, v))
        .join("");
      push({ name: "PaxHeader", type: "x", data: body });
    }
    push(e);
  }
  parts.push(new Uint8Array(1024));
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export function gzip(bytes: Uint8Array): Uint8Array {
  return new Uint8Array(gzipSync(bytes));
}

/**
 * A .tar.gz shaped like GitHub's codeload tarballs: a pax global header with the commit SHA,
 * then everything inside one top folder.
 */
export function githubTarball(
  files: Record<string, string | Uint8Array>,
  opts: { top?: string; sha?: string } = {},
): Uint8Array {
  const top = opts.top ?? "owner-repo-abc1234";
  const sha = opts.sha ?? "0123456789abcdef0123456789abcdef01234567";
  const entries: TarEntrySpec[] = [
    { name: "pax_global_header", type: "g", data: paxRecord("comment", sha) },
    { name: `${top}/`, type: "5" },
  ];
  const dirs = new Set<string>();
  for (const [path, data] of Object.entries(files)) {
    const segs = path.split("/");
    for (let i = 1; i < segs.length; i++) {
      const dir = segs.slice(0, i).join("/");
      if (!dirs.has(dir)) {
        dirs.add(dir);
        entries.push({ name: `${top}/${dir}/`, type: "5" });
      }
    }
    const full = `${top}/${path}`;
    entries.push(full.length <= 100 ? { name: full, data } : { name: full.slice(0, 100), pax: { path: full }, data });
  }
  return gzip(buildTar(entries));
}
