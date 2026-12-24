import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { scan } from "@breakdate/core";
import { extractRepoArchive, extractTextFiles, RepoArchiveError } from "./repo-files";
import { buildTar, githubTarball, gzip, paxRecord, type TarEntrySpec } from "@/test/helpers/tar";

const TOP = "owner-repo-abc1234";
const SHA = "0123456789abcdef0123456789abcdef01234567";

function tgz(entries: TarEntrySpec[], withTop = true): Uint8Array {
  const head: TarEntrySpec[] = withTop
    ? [{ name: "pax_global_header", type: "g", data: paxRecord("comment", SHA) }, { name: `${TOP}/`, type: "5" }]
    : [];
  return gzip(buildTar([...head, ...entries]));
}

async function expectCode(p: Promise<unknown>, code: RepoArchiveError["code"]) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(RepoArchiveError);
  expect((err as RepoArchiveError).code).toBe(code);
}

describe("extractRepoArchive: normal archives", () => {
  it("extracts text files, strips the top folder and reads the commit SHA", async () => {
    const r = await extractRepoArchive(
      githubTarball({ "src/chat.py": 'model = "gpt-4o"\n', "package.json": "{}", "README.md": "# hi" }),
    );
    expect(r.topFolder).toBe(TOP);
    expect(r.commitSha).toBe(SHA);
    expect(r.files.map((f) => f.path).sort()).toEqual(["README.md", "package.json", "src/chat.py"]);
    expect(r.files.find((f) => f.path === "src/chat.py")?.content).toBe('model = "gpt-4o"\n');
    expect(r.totalFiles).toBe(3);
  });

  it("returns files that @breakdate/core can scan", async () => {
    const files = await extractTextFiles(
      githubTarball({ "app.py": 'client.chat.completions.create(model="gpt-4o", messages=[])\n' }),
    );
    const result = scan(files, { today: "2026-12-22" });
    expect(result.findings.some((f) => f.match === "gpt-4o")).toBe(true);
  });

  it("reads long paths from the ustar prefix field (git archive does this)", async () => {
    const dir = `${TOP}/src/very/deep/folder/structure/that/keeps/going/and/going`;
    const name = "a-file-name-that-is-long-enough-to-push-the-total-past-one-hundred-characters.ts";
    expect(`${dir}/${name}`.length).toBeGreaterThan(100);
    const r = await extractRepoArchive(tgz([{ name, prefix: dir, data: "x" }]));
    expect(r.files.map((f) => f.path)).toEqual([`${dir.slice(TOP.length + 1)}/${name}`]);
  });

  it("ignores the prefix field in GNU-format headers", async () => {
    const r = await extractRepoArchive(tgz([{ name: `${TOP}/a.ts`, prefix: "junk", magic: "gnu", data: "x" }]));
    expect(r.files.map((f) => f.path)).toEqual(["a.ts"]);
  });

  it("reads pax path headers and GNU long names", async () => {
    const long = `${TOP}/${"d/".repeat(80)}file.ts`;
    const r = await extractRepoArchive(
      tgz([
        { name: "short-alias", pax: { path: long }, data: "pax" },
        { name: "././@LongLink", type: "L", data: `${TOP}/gnu/${"g".repeat(150)}.ts\0` },
        { name: "truncated", data: "gnu" },
      ]),
    );
    expect(r.files.map((f) => f.content)).toEqual(["pax", "gnu"]);
    expect(r.files[0]!.path).toBe(long.slice(TOP.length + 1));
    expect(r.files[1]!.path).toBe(`gnu/${"g".repeat(150)}.ts`);
  });

  it("accepts plain tar bytes, an ArrayBuffer, a ReadableStream and an async iterable", async () => {
    const plain = buildTar([{ name: `${TOP}/`, type: "5" }, { name: `${TOP}/a.ts`, data: "a" }]);
    const gz = gzip(plain);
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(gz.subarray(0, 10));
        c.enqueue(gz.subarray(10));
        c.close();
      },
    });
    async function* iter() {
      yield gz.subarray(0, 5);
      yield gz.subarray(5);
    }
    for (const input of [plain, gz.slice().buffer, stream, iter()]) {
      expect((await extractTextFiles(input)).map((f) => f.path)).toEqual(["a.ts"]);
    }
  });

  it("can keep paths as they are with stripTopFolder: false", async () => {
    const gz = gzip(buildTar([{ name: "a.ts", data: "a" }, { name: "lib/b.ts", data: "b" }]));
    const files = await extractTextFiles(gz, { stripTopFolder: false });
    expect(files.map((f) => f.path)).toEqual(["a.ts", "lib/b.ts"]);
  });

  it("keeps a UTF-8 byte order mark so files can be written back unchanged", async () => {
    const bom = new Uint8Array([0xef, 0xbb, 0xbf, 0x61]);
    const files = await extractTextFiles(tgz([{ name: `${TOP}/bom.ts`, data: bom }]));
    expect(files[0]!.content).toBe("\ufeffa");
  });
});

describe("extractRepoArchive: limits", () => {
  it("stops a gzip bomb at the unpacked limit without unpacking it all", async () => {
    // 64 MB of zeros compresses to about 64 KB.
    const bomb = tgz([{ name: `${TOP}/zeros.txt`, data: new Uint8Array(64 * 1024 * 1024) }]);
    expect(bomb.length).toBeLessThan(1024 * 1024);
    const t = Date.now();
    await expectCode(extractRepoArchive(bomb, { maxUncompressedBytes: 4 * 1024 * 1024 }), "too-large");
    expect(Date.now() - t).toBeLessThan(5000);
  });

  it("rejects a plain tar over the unpacked limit", async () => {
    const plain = buildTar([{ name: `${TOP}/`, type: "5" }, { name: `${TOP}/a.txt`, data: "x".repeat(10_000) }]);
    await expectCode(extractRepoArchive(plain, { maxUncompressedBytes: 4096 }), "too-large");
  });

  it("rejects downloads over the compressed limit and stops reading the stream", async () => {
    await expectCode(extractRepoArchive(new Uint8Array(2048), { maxCompressedBytes: 1024 }), "too-large");
    let pulled = 0;
    let cancelled = false;
    const endless = new ReadableStream<Uint8Array>({
      pull(c) {
        pulled++;
        c.enqueue(new Uint8Array(64 * 1024));
      },
      cancel() {
        cancelled = true;
      },
    });
    await expectCode(extractRepoArchive(endless, { maxCompressedBytes: 1024 * 1024 }), "too-large");
    expect(cancelled).toBe(true);
    expect(pulled).toBeLessThan(40);

    let yielded = 0;
    let finished = false;
    async function* forever() {
      try {
        for (;;) {
          yielded++;
          yield new Uint8Array(64 * 1024);
        }
      } finally {
        finished = true;
      }
    }
    await expectCode(extractRepoArchive(forever(), { maxCompressedBytes: 1024 * 1024 }), "too-large");
    expect(finished).toBe(true);
    expect(yielded).toBeLessThan(40);
  });

  it("rejects archives with too many files", async () => {
    const entries: TarEntrySpec[] = [];
    for (let i = 0; i < 3000; i++) entries.push({ name: `${TOP}/f${i}.ts`, data: "x" });
    await expectCode(extractRepoArchive(tgz(entries), { maxFiles: 1000 }), "too-many-files");
    const ok = await extractRepoArchive(tgz(entries), { maxFiles: 3000 });
    expect(ok.files).toHaveLength(3000);
  });

  it("skips files over the per-file limit (default 1 MB)", async () => {
    const mb = 1024 * 1024;
    const r = await extractRepoArchive(
      tgz([
        { name: `${TOP}/exact.txt`, data: "a".repeat(mb) },
        { name: `${TOP}/over.txt`, data: "a".repeat(mb + 1) },
      ]),
    );
    expect(r.files.map((f) => f.path)).toEqual(["exact.txt"]);
    expect(r.skipped.tooLarge).toBe(1);
  });

  it("skips paths longer than maxPathLength", async () => {
    const r = await extractRepoArchive(
      tgz([{ name: "x", pax: { path: `${TOP}/${"a".repeat(50)}.ts` }, data: "a" }]),
      { maxPathLength: 20 },
    );
    expect(r.files).toEqual([]);
    expect(r.skipped.badPath).toBe(1);
  });
});

describe("extractRepoArchive: what is skipped", () => {
  it("skips binary files: NUL bytes, invalid UTF-8 and binary extensions", async () => {
    const r = await extractRepoArchive(
      tgz([
        { name: `${TOP}/nul.ts`, data: new Uint8Array([0x61, 0x00, 0x62]) },
        { name: `${TOP}/latin1.ts`, data: new Uint8Array([0x63, 0x61, 0x66, 0xe9]) },
        { name: `${TOP}/logo.PNG`, data: "not really a png" },
        { name: `${TOP}/font.woff2`, data: "x" },
        { name: `${TOP}/ok.ts`, data: "café" },
      ]),
    );
    expect(r.files.map((f) => f.path)).toEqual(["ok.ts"]);
    expect(r.skipped.binary).toBe(4);
  });

  it("skips vendored folders and lockfiles, and leaves env folders to core", async () => {
    const r = await extractRepoArchive(
      githubTarball({
        "node_modules/a/index.js": "x",
        "packages/x/node_modules/b.js": "x",
        "dist/c.js": "x",
        ".git/config": "x",
        ".venv/lib/x.py": "x",
        "package-lock.json": "{}",
        "web/yarn.lock": "x",
        "src/env/config.ts": "kept",
        "src/main.ts": "kept",
      }),
    );
    expect(r.files.map((f) => f.path).sort()).toEqual(["src/env/config.ts", "src/main.ts"]);
    expect(r.skipped.ignored).toBe(7);
  });

  it("never follows or reads symbolic or hard links", async () => {
    const r = await extractRepoArchive(
      tgz([
        { name: `${TOP}/src/a.ts`, data: "real" },
        { name: `${TOP}/passwd`, type: "2", linkname: "/etc/passwd" },
        { name: `${TOP}/up`, type: "2", linkname: "../../../../etc/shadow" },
        { name: `${TOP}/hard`, type: "1", linkname: `${TOP}/src/a.ts` },
      ]),
    );
    expect(r.files.map((f) => f.path)).toEqual(["src/a.ts"]);
    expect(r.skipped.links).toBe(3);
  });

  it("skips devices, FIFOs and other special entries", async () => {
    const r = await extractRepoArchive(
      tgz([
        { name: `${TOP}/dev`, type: "3" },
        { name: `${TOP}/fifo`, type: "6" },
      ]),
    );
    expect(r.files).toEqual([]);
    expect(r.skipped.other).toBe(2);
  });

  it("skips path tricks instead of resolving them", async () => {
    const r = await extractRepoArchive(
      tgz([
        { name: `${TOP}/../../etc/passwd`, data: "x" },
        { name: "/etc/passwd", data: "x" },
        { name: `${TOP}/a/../../b.txt`, data: "x" },
        { name: `${TOP}\\..\\win.txt`, data: "x" },
        { name: "C:/boot.ini", data: "x" },
        { name: `${TOP}/ctrl\u0001.txt`, data: "x" },
        { name: "alias", pax: { path: "../outside.txt" }, data: "x" },
        { name: "other-folder/file.txt", data: "x" },
        { name: `${TOP}/./src/./fine.ts`, data: "fine" },
      ]),
    );
    expect(r.files).toEqual([{ path: "src/fine.ts", content: "fine" }]);
    expect(r.skipped.badPath).toBe(7);
    expect(r.skipped.outsideRoot).toBe(1);
  });

  it("keeps the first copy of a duplicated path", async () => {
    const r = await extractRepoArchive(
      tgz([
        { name: `${TOP}/a.ts`, data: "first" },
        { name: `${TOP}/a.ts`, data: "second" },
      ]),
    );
    expect(r.files).toEqual([{ path: "a.ts", content: "first" }]);
    expect(r.skipped.duplicate).toBe(1);
  });
});

describe("extractRepoArchive: corrupt input", () => {
  it("rejects data that is not gzip or tar", async () => {
    await expectCode(extractRepoArchive(new Uint8Array([0x1f, 0x8b, 1, 2, 3, 4, 5])), "bad-archive");
    await expectCode(extractRepoArchive(new TextEncoder().encode("x".repeat(600))), "bad-archive");
  });

  it("rejects a bad header checksum", async () => {
    await expectCode(extractRepoArchive(tgz([{ name: `${TOP}/a.ts`, data: "a", badChecksum: true }])), "bad-archive");
  });

  it("rejects a size that runs past the end of the archive", async () => {
    const tar = buildTar([{ name: `${TOP}/`, type: "5" }, { name: `${TOP}/a.ts`, data: "a", fakeSize: 999_999 }]);
    await expectCode(extractRepoArchive(gzip(tar)), "bad-archive");
  });

  it("rejects base-256 sizes", async () => {
    const tar = buildTar([{ name: `${TOP}/`, type: "5" }, { name: `${TOP}/a.ts`, data: "a" }]);
    tar[512 + 124] = 0x80;
    await expectCode(extractRepoArchive(tar), "bad-archive");
  });

  it("rejects an archive without one top folder when stripping it", async () => {
    await expectCode(extractRepoArchive(gzip(buildTar([{ name: "loose.ts", data: "x" }]))), "bad-archive");
  });

  it("returns nothing for an empty archive", async () => {
    const r = await extractRepoArchive(gzip(new Uint8Array(1024)));
    expect(r.files).toEqual([]);
    expect(r.commitSha).toBeNull();
  });
});

describe("repo-files module", () => {
  it("never imports the filesystem", () => {
    const src = readFileSync(new URL("./repo-files.ts", import.meta.url), "utf8");
    expect(src).not.toMatch(/from\s+["'](node:)?fs(\/promises)?["']/);
    expect(src).not.toMatch(/require\(\s*["'](node:)?fs/);
  });
});
