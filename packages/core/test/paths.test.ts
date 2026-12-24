import { describe, expect, test } from "vitest";
import { DEFAULT_IGNORES, classifyPath, daysBetween, formatDate, matchesIgnore, readOrder, scan } from "../src/index.js";
import { TODAY, fixtureEvents } from "./fixtures/events.js";

describe("classifyPath", () => {
  test.each([
    ["app/chat.py", "code"],
    ["src/index.ts", "code"],
    ["tests/test_chat.py", "test"],
    ["test/chat.test.ts", "test"],
    ["src/__tests__/chat.ts", "test"],
    ["src/chat.test.ts", "test"],
    ["src/chat.spec.js", "test"],
    ["app/test_chat.py", "test"],
    ["app/chat_test.py", "test"],
    ["README.md", "docs"],
    ["docs/page.mdx", "docs"],
    ["guide.rst", "docs"],
    ["notes.txt", "docs"],
    ["docs/examples/chat.py", "docs"],
    [".env", "env"],
    [".env.local", "env"],
    ["deploy/prod.env", "env"],
    ["config/app.json", "config"],
    ["config/app.yaml", "config"],
    ["ci.yml", "config"],
    ["pyproject.toml", "config"],
    ["setup.cfg", "config"],
    ["tox.ini", "config"],
    ["analysis.ipynb", "notebook"],
    ["./src\\win\\path.ts", "code"],
  ])("%s -> %s", (path, ctx) => {
    expect(classifyPath(path)).toBe(ctx);
  });
});

describe("skipping files", () => {
  const model = 'MODEL = "gpt-4o"\n';

  test("DEFAULT_IGNORES lists the vendored folders", () => {
    for (const d of ["node_modules", ".git", "dist", "build", ".next", "out", "vendor", "venv", ".venv", "env", "__pycache__", ".tox", "coverage", ".turbo", ".cache", "site-packages"]) {
      expect(DEFAULT_IGNORES).toContain(d);
    }
  });

  test("ignored folders, lockfiles, minified files, binaries and big files are skipped and counted", () => {
    const files = [
      { path: "app/a.py", content: model },
      { path: "node_modules/x/a.py", content: model },
      { path: "env/lib/a.py", content: model },
      { path: "coverage/a.py", content: model },
      { path: "package-lock.json", content: '{"x": "gpt-4o"}' },
      { path: "Cargo.lock", content: 'name = "gpt-4o"' },
      { path: "uv.lock", content: 'name = "gpt-4o"' },
      { path: "Pipfile.lock", content: '{"x": "gpt-4o"}' },
      { path: "pnpm-lock.yaml", content: "gpt-4o: 1" },
      { path: "web/app.min.js", content: 'x="gpt-4o"' },
      { path: "bin/blob", content: "\u0000gpt-4o" },
      { path: "app/huge.py", content: model + "x".repeat(1024 * 1024) },
      { path: "README.md", content: "gpt-4o here" },
    ];
    const r = scan(files, { today: TODAY, events: fixtureEvents });
    expect(r.filesScanned).toBe(1);
    expect(r.filesSkipped).toBe(files.length - 1);
    expect(r.findings.map((f) => f.file)).toEqual(["app/a.py"]);
  });

  test("a folder named like an ignore is fine as a file name", () => {
    const r = scan([{ path: "app/env.py", content: model }], { today: TODAY, events: fixtureEvents });
    expect(r.findings).toHaveLength(1);
  });

  test("extra ignore patterns", () => {
    expect(matchesIgnore("a/fixtures/b.py", "fixtures")).toBe(true);
    expect(matchesIgnore("src/legacy/x.ts", "src/legacy")).toBe(true);
    expect(matchesIgnore("src/legacy2/x.ts", "src/legacy")).toBe(false);
    expect(matchesIgnore("src/old/x.gen.ts", "**/*.gen.ts")).toBe(true);
    expect(matchesIgnore("x.gen.ts", "*.gen.ts")).toBe(true);
    const r = scan(
      [
        { path: "app/a.py", content: model },
        { path: "examples/b.py", content: model },
        { path: "src/gen/c.py", content: model },
      ],
      { today: TODAY, events: fixtureEvents, ignore: ["examples", "src/gen/"] },
    );
    expect(r.findings.map((f) => f.file)).toEqual(["app/a.py"]);
    expect(r.filesSkipped).toBe(2);
  });

  test("docs are scanned only with includeDocs", () => {
    const files = [{ path: "docs/setup.md", content: "Set OPENAI_MODEL to gpt-4o-mini\n" }];
    expect(scan(files, { today: TODAY, events: fixtureEvents }).findings).toEqual([]);
    const r = scan(files, { today: TODAY, events: fixtureEvents, includeDocs: true });
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]).toMatchObject({ context: "docs", fixable: false, model: "gpt-4o-mini" });
  });
});

describe("dates", () => {
  test("daysBetween counts whole days, negative in the past", () => {
    expect(daysBetween("2026-12-22", "2027-01-14")).toBe(23);
    expect(daysBetween("2026-12-22", "2026-12-22")).toBe(0);
    expect(daysBetween("2026-12-22", "2025-06-01")).toBe(-569);
    expect(daysBetween("2028-02-28", "2028-03-01")).toBe(2);
  });
  test("bad dates throw", () => {
    expect(() => daysBetween("2026-02-30", "2027-01-01")).toThrow();
    expect(() => daysBetween("22/12/2026", "2027-01-01")).toThrow();
    expect(() => scan([], { today: "yesterday" })).toThrow();
  });
  test("formatDate", () => {
    expect(formatDate("2027-01-14")).toBe("14 Jan 2027");
    expect(formatDate("2027-02-01")).toBe("1 Feb 2027");
  });
});

describe("readOrder: code before data", () => {
  test("a scan cut short by a cap has read the code, then the data files nearest the top", () => {
    const paths = ["a/deep/run/1.json", "a/deep/run/2.json", "app/main.py", "config/settings.yaml", "package.json", "web/config.json", "web/index.ts"];
    expect(readOrder(paths)).toEqual(["app/main.py", "config/settings.yaml", "web/index.ts", "package.json", "web/config.json", "a/deep/run/1.json", "a/deep/run/2.json"]);
  });
});
