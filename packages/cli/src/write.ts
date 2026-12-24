// Safe writes for `breakdate fix --write`: only changed files, same line endings, same byte order mark,
// same file mode, and never over a file that changed on disk since we read it.
import * as fs from "node:fs";
import * as path from "node:path";
import { randomBytes } from "node:crypto";
import { sha256, type LoadedFile } from "./files.js";

const BOM = Buffer.from([0xef, 0xbb, 0xbf]);

/**
 * Keep the file's line endings. If every line break in the original is CRLF, any bare LF the fix
 * added becomes CRLF. Files with mixed or LF endings are left as the fixer wrote them.
 */
export function matchLineEndings(original: string, updated: string): string {
  const lf = (original.match(/\n/g) ?? []).length;
  const crlf = (original.match(/\r\n/g) ?? []).length;
  if (lf > 0 && lf === crlf) return updated.replace(/\r?\n/g, "\r\n");
  return updated;
}

export function encodeFile(f: LoadedFile, content: string): Buffer {
  const body = Buffer.from(matchLineEndings(f.content, content), "utf8");
  return f.bom ? Buffer.concat([BOM, body]) : body;
}

/** Reason the file must not be written, or null if it is exactly as we read it. */
export function changedOnDisk(f: LoadedFile): string | null {
  let st: fs.Stats;
  try {
    st = fs.lstatSync(f.abs);
  } catch {
    return "it was deleted";
  }
  if (!st.isFile()) return "it is no longer a regular file";
  let buf: Buffer;
  try {
    buf = fs.readFileSync(f.abs);
  } catch {
    return "it can no longer be read";
  }
  return sha256(buf) === f.hash ? null : "it changed after Breakdate read it";
}

/**
 * Write a file in place of the original: write a temp file next to it with the same mode, then rename it
 * over the original. Falls back to a direct write where rename over an open file is not allowed.
 */
export function writeFileSafely(f: LoadedFile, data: Buffer): void {
  const dir = path.dirname(f.abs);
  const tmp = path.join(dir, `.${path.basename(f.abs)}.breakdate-${process.pid}-${randomBytes(4).toString("hex")}.tmp`);
  try {
    fs.writeFileSync(tmp, data, { mode: f.mode, flag: "wx" });
    fs.chmodSync(tmp, f.mode);
    fs.renameSync(tmp, f.abs);
  } catch (err) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      // nothing to clean up
    }
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "EPERM" || code === "EACCES" || code === "EXDEV" || code === "EBUSY") {
      fs.writeFileSync(f.abs, data);
      fs.chmodSync(f.abs, f.mode);
      return;
    }
    throw err;
  }
}
