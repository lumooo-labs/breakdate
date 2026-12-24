// Path rules: what to skip and how to label each file.
import type { FileContext } from "./contract.js";

/**
 * Directory names skipped at any depth. "env" is the exception: it is skipped at the project root,
 * or deeper only when it looks like a virtualenv (env/bin, env/lib/python*, env/Scripts, env/pyvenv.cfg),
 * because projects also keep source and config in folders named env.
 */
export const DEFAULT_IGNORES: readonly string[] = [
  "node_modules",
  ".git",
  "dist",
  "build",
  ".next",
  "out",
  "vendor",
  "venv",
  ".venv",
  "env",
  "__pycache__",
  ".tox",
  "coverage",
  ".turbo",
  ".cache",
  "site-packages",
  // vendored copies of other projects' code (pip's _vendor, Chromium-style third_party)
  "_vendor",
  "_vendored",
  "third_party",
];

/** Lockfiles are skipped: they name packages, not models, and are never hand-edited. */
export const LOCKFILES: readonly string[] = [
  "package-lock.json",
  "npm-shrinkwrap.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "bun.lock",
  "poetry.lock",
  "Pipfile.lock",
  "uv.lock",
  "Cargo.lock",
  "composer.lock",
  "Gemfile.lock",
  "go.sum",
  "MODULE.bazel.lock",
];

/** Characters at the start of a file that are checked for a NUL byte before anything else. */
export const BINARY_SNIFF_CHARS = 8192;
/** Largest file scanned, in characters. */
export const MAX_FILE_CHARS = 1024 * 1024;
/** Lines longer than this are never edited, and are skipped in files that look minified. */
export const MAX_LINE_CHARS = 2000;

const MINIFIABLE_EXT = new Set(["js", "mjs", "cjs", "css"]);

/** A JS or CSS file where at least half of the non-empty lines are longer than MAX_LINE_CHARS. */
export function looksMinified(path: string, content: string): boolean {
  if (!MINIFIABLE_EXT.has(extension(path))) return false;
  let total = 0;
  let long = 0;
  let s = 0;
  while (s <= content.length) {
    let e = content.indexOf("\n", s);
    if (e < 0) e = content.length;
    if (e > s) {
      total++;
      if (e - s > MAX_LINE_CHARS) long++;
    }
    if (e >= content.length) break;
    s = e + 1;
  }
  return total > 0 && long * 2 >= total;
}

const IGNORE_SET = new Set(DEFAULT_IGNORES);
const LOCK_SET = new Set(LOCKFILES);
const BINARY_EXT = new Set([
  "png", "jpg", "jpeg", "gif", "webp", "ico", "bmp", "tif", "tiff", "pdf", "zip", "gz", "tgz", "bz2", "xz", "7z",
  "rar", "jar", "war", "class", "so", "dll", "dylib", "exe", "bin", "o", "a", "woff", "woff2", "ttf", "otf", "eot",
  "mp3", "mp4", "mov", "avi", "wav", "flac", "ogg", "webm", "pyc", "pyo", "wasm", "sqlite", "db", "lockb", "map",
  // archives, media and model weights that are often large
  "tar", "zst", "lz4", "mkv", "m4a", "aac", "opus", "heic", "heif", "avif", "psd", "dmg", "iso", "deb", "rpm", "msi",
  "apk", "ipa", "onnx", "pt", "pth", "ckpt", "safetensors", "h5", "hdf5", "pkl", "pickle", "npy", "npz", "parquet",
  "feather", "avro", "orc", "tflite", "gguf", "glb", "fbx", "blend",
  "mpg", "mpeg", "m4v", "wmv", "flv", "3gp", "aif", "aiff", "wma", "jxl", "jp2", "svgz", "icns", "docx", "xlsx", "pptx",
  "odt", "epub", "whl", "nupkg", "ggml", "keras", "joblib", "mlmodel", "tfrecord", "arrow",
]);

/**
 * True for a path whose extension marks a binary file (images, media, archives, model weights). Callers that read
 * files from disk can use it, with a NUL byte check on the first BINARY_SNIFF_CHARS bytes, before any size check:
 * a large binary file is binary, not text too large to scan.
 */
export function binaryExtension(path: string): boolean {
  return BINARY_EXT.has(extension(normalizePath(path)));
}

export function normalizePath(path: string): string {
  let p = path.replace(/\\/g, "/");
  while (p.startsWith("./")) p = p.slice(2);
  return p.replace(/^\/+/, "");
}

export function basename(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? path : path.slice(i + 1);
}

/** Suffixes of template copies ("config.yaml.example"): the file is read as the extension before them. */
const TEMPLATE_SUFFIX = /\.(?:example|sample|template|tmpl|tpl|dist)$/i;

/**
 * Lower-case extension of a path. For template copies the extension before the suffix counts:
 * "cli-config.yaml.example" is "yaml", "settings.json.dist" is "json". A bare "x.example" stays "example".
 */
export function extension(path: string): string {
  let b = basename(path);
  if (TEMPLATE_SUFFIX.test(b)) {
    const inner = b.replace(TEMPLATE_SUFFIX, "");
    if (inner.lastIndexOf(".") > 0) b = inner;
  }
  const i = b.lastIndexOf(".");
  return i <= 0 ? "" : b.slice(i + 1).toLowerCase();
}

function isEnvName(b: string): boolean {
  return b === ".env" || b.startsWith(".env.") || (b.endsWith(".env") && b.length > 4);
}

/** Folders that hold tests or test data at any depth. */
const TEST_DIRS = new Set([
  "tests",
  "test",
  "__tests__",
  "__snapshots__",
  "__fixtures__",
  "__testfixtures__",
  "__mocks__",
  "fixtures",
  "testdata",
  "test-data",
  "test_data",
  "cassettes",
  // end-to-end suites, spec folders, mocks and saved test data
  "e2e",
  "__e2e__",
  "__integration__",
  // Rust benchmarks (cargo bench)
  "benches",
  "specs",
  "spec",
  "mocks",
  "mock",
  "__data__",
  "testing",
  // static type-check suites (pyright, mypy, tsd): compiled or checked, never run
  "typechecking",
  "typecheck",
  "type_tests",
  "type-tests",
  "typetests",
]);
/** Folders named like unit_tests, integration_tests, environment_tests or ecosystem-tests. */
const TEST_DIR_SUFFIX = /^[\w.-]+[_-]tests?$/;
/** Folders of test helpers and fixtures kept outside test folders: test-utils, _test-utils, test_fixtures, testutils. */
const TEST_HELPER_DIR = /^_?test[-_]?(?:utils?|helpers?|fixtures?|support|harness|kit)$/i;

/** True for a folder name that holds tests or test data (Tests/ in Swift and C# projects counts too). */
function testDirName(d: string): boolean {
  return TEST_DIRS.has(d) || TEST_DIRS.has(d.toLowerCase()) || TEST_DIR_SUFFIX.test(d) || TEST_HELPER_DIR.test(d);
}

/** True for a file name that marks a test, a snapshot or seed data. */
function testFileName(b: string): boolean {
  return (
    /\.(?:test|spec|vitest)(?:-d)?\.[^/]+$/.test(b) ||
    // tests named for where or how they run: x.servertest.ts, x.clienttest.tsx, x.unit-test.ts, x.gatewaye2e.ts
    /\.(?:server|client|browser|node|edge|worker|web|ui|api|db|unit|integration|int|e2e|smoke|func(?:tional)?|component|contract)[-_]?tests?\.[^/]+$/i.test(b) ||
    /\.\w*e2e(?:[-_](?:spec|tests?))?\.[^/]+$|[_-]e2e\.[cm]?[jt]sx?$/i.test(b) ||
    // test runner setup files: vitest.setup.ts, jest.setup.js, setupTests.ts, playwright.setup.ts
    /^(?:vitest|jest|playwright)\.setup\.[^/]+$|^setup-?tests?\.[^/]+$/i.test(b) ||
    // Storybook stories and their data: mock arguments for a UI preview, never a request
    /\.stor(?:y|ies)\.[^/]+$|[._-]story[-_]?data\.[^/]+$/i.test(b) ||
    // Swift, Java, Kotlin, Scala, C# and Groovy test classes: ClientTests.swift, ClientTest.java. "Spec" names a test
    // only in Scala and Groovy (ClientSpec.scala): in Java and Kotlin it is often app code (ChatModelSpec.java).
    /[a-z0-9]Tests?\.(?:swift|java|kt|kts|scala|cs|groovy)$|[a-z0-9]Spec\.(?:scala|groovy)$/.test(b) ||
    /^test_.*\.py$/.test(b) ||
    /_test\.py$/.test(b) ||
    b === "conftest.py" ||
    // Go, Rust, Ruby, Elixir and Dart test files
    /_test\.(?:go|rs|rb|exs|dart)$/.test(b) ||
    /_tests\.rs$/.test(b) ||
    b === "tests.rs" ||
    /_spec\.rb$/.test(b) ||
    /\.snap$/.test(b) ||
    // SQL seed data: seed.sql, seeds.sql, seed_users.sql, users.seed.sql
    /^seeds?(?:[._-][^/]*)?\.sql$/i.test(b) ||
    /\.seeds?\.sql$/i.test(b) ||
    // fixtures, mocks and fakes: fixture.mjs, llm.mock.ts, fake_llm.py, fakeData.ts, MockClient.js, chatFixture.ts
    /(?:^|[._-])(?:fixtures?|mocks?|fakes?)(?:[._-]|$)/i.test(b) ||
    /^(?:[Ff]ake|[Mm]ock)[A-Z]/.test(b) ||
    /[a-z](?:Fixtures?|Mocks?|Fakes?)\./.test(b) ||
    // test helper modules: testUtils.ts, test-utils.js, test_helpers.py, _test_data.py, testing.py
    /^_?test[-_]?(?:utils?|helpers?|support|data)\.[^/]+$/i.test(b) ||
    /^testing\.[^/]+$/.test(b)
  );
}

/** GitHub issue, discussion and pull request templates: forms and text shown to people, never settings. */
function githubTemplate(dirs: string[], b: string): boolean {
  return dirs.some((d) => /^(?:ISSUE_TEMPLATE|DISCUSSION_TEMPLATE|PULL_REQUEST_TEMPLATE)$/i.test(d)) || /^(?:ISSUE|PULL_REQUEST)_TEMPLATE(?:\.|$)/i.test(b);
}

/**
 * Label a file by its path.
 * docs: *.md, *.mdx, *.rst, *.txt, anything under docs/, GitHub issue, discussion and pull request templates
 * env: .env, .env.*, *.env
 * notebook: *.ipynb
 * test: tests/, test/, __tests__/, __snapshots__/, __fixtures__/, __testfixtures__/, __mocks__/, fixtures/, testdata/,
 *   cassettes/, e2e/, specs/, spec/, mocks/, mock/, __data__/, testing/, typechecking/ and other type-check folders,
 *   folders ending in _tests or -tests, test helper folders (test-utils/, _test-utils/, test-fixtures/), Tests/,
 *   __e2e__/, __integration__/, benches/ (Rust),
 *   *.test.*, *.spec.*, *.vitest.*, *.test-d.ts, *.servertest.ts, *.clienttest.tsx, *.e2e.ts, test runner setup files (vitest.setup.ts, setupTests.ts), Storybook
 *   stories (*.stories.tsx, *-story-data.ts), Swift, JVM and C# test classes
 *   (ClientTests.swift, ClientTest.java), test_*.py, *_test.py, conftest.py, *_test.go, *_test.rs, *_tests.rs, tests.rs, *_spec.rb,
 *   *.snap, seed SQL files and *.sql under seeds/, fixture, mock or fake files (fixture.mjs, llm.mock.ts, fakeData.ts), and
 *   test helper modules (testUtils.ts, test-utils.js, _test_data.py, testing.py)
 * config: *.json, *.yaml, *.yml, *.toml, *.ini, *.cfg (and .jsonc, .json5, .jsonl), *.prompt (YAML front matter, then text)
 * code: everything else
 */
export function classifyPath(path: string): FileContext {
  const p = normalizePath(path);
  const b = basename(p);
  const ext = extension(p);
  if (ext === "md" || ext === "mdx" || ext === "mdc" || ext === "rst" || ext === "txt") return "docs";
  if (isEnvName(b)) return "env";
  if (ext === "ipynb") return "notebook";
  const segs = p.split("/");
  const dirs = segs.slice(0, -1);
  if (githubTemplate(dirs, b)) return "docs";
  if (
    dirs.some((d) => testDirName(d) || (ext === "sql" && (d === "seeds" || d === "seed"))) ||
    testFileName(b)
  ) {
    return "test";
  }
  if (dirs.some((d) => d === "docs")) return "docs";
  if (["json", "jsonc", "json5", "jsonl", "yaml", "yml", "toml", "ini", "cfg", "prompt"].includes(ext)) return "config";
  return "code";
}

function globToRegex(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === "*") {
      if (glob[i + 1] === "*") {
        re += ".*";
        i++;
        if (glob[i + 1] === "/") i++;
      } else re += "[^/]*";
    } else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}(?:/.*)?$`);
}

/**
 * True if `path` matches a user ignore pattern.
 * A pattern with no "/" matches any path segment (like .gitignore): "fixtures" skips "a/fixtures/b.py".
 * A pattern with "/" is a prefix from the root: "src/legacy" skips "src/legacy/x.ts".
 * "*" matches within a segment, "**" across segments.
 */
export function matchesIgnore(path: string, pattern: string): boolean {
  const p = normalizePath(path);
  let pat = normalizePath(pattern.trim());
  if (!pat) return false;
  if (pat.endsWith("/")) pat = pat.slice(0, -1);
  const hasGlob = /[*?]/.test(pat);
  if (!pat.includes("/")) {
    const segs = p.split("/");
    if (!hasGlob) return segs.includes(pat);
    const re = globToRegex(pat);
    return segs.some((s) => re.test(s));
  }
  if (!hasGlob) return p === pat || p.startsWith(pat + "/");
  return globToRegex(pat).test(p);
}

/** Path segments after a folder named env that mark it as a virtualenv. */
function isVirtualenvTail(rest: string[]): boolean {
  const a = rest[0] ?? "";
  if (rest.length === 1 && a === "pyvenv.cfg") return true;
  if (a === "bin" || a === "Scripts" || a === "include") return true;
  return (a === "lib" || a === "lib64") && /^python/.test(rest[1] ?? "");
}

export type SkipReason =
  | "ignored-dir"
  | "ignored-pattern"
  | "lockfile"
  | "minified"
  | "binary"
  | "too-large"
  | "docs"
  | "data"
  | "report";

/** Tabular data files: rows of results, never code that calls a model. */
const DATA_EXT = new Set(["csv", "tsv"]);

/**
 * Reports written by Breakdate or other scanners: SARIF files, and JSON whose start shows a Breakdate report
 * (`"schemaVersion"` and a tool named "breakdate") or a SARIF log. Scanning them would count every finding again.
 */
export function looksLikeReport(path: string, content: string): boolean {
  const ext = extension(path);
  if (ext === "sarif") return true;
  if (ext !== "json") return false;
  const head = content.slice(0, 2048);
  if (/"schemaVersion"\s*:/.test(head) && /"name"\s*:\s*"breakdate"/.test(head)) return true;
  return /"\$schema"\s*:\s*"[^"]*sarif[^"]*"/i.test(head) || (/"version"\s*:\s*"2\.1\.0"/.test(head) && /"runs"\s*:/.test(head));
}

/** Why a file is not scanned, or null if it is scanned. */
export function skipReason(
  path: string,
  content: string,
  opts: { includeDocs?: boolean; ignore?: string[] },
): SkipReason | null {
  const p = normalizePath(path);
  const segs = p.split("/");
  for (let i = 0; i < segs.length - 1; i++) {
    const s = segs[i]!;
    if (s === "env") {
      if (i === 0 || isVirtualenvTail(segs.slice(i + 1))) return "ignored-dir";
      continue;
    }
    if (IGNORE_SET.has(s)) return "ignored-dir";
  }
  if (opts.ignore?.some((pat) => matchesIgnore(p, pat))) return "ignored-pattern";
  const b = basename(p);
  if (LOCK_SET.has(b)) return "lockfile";
  if (/\.min\.(js|mjs|cjs|css)$/i.test(b) || /[.-]bundle\.min\./i.test(b)) return "minified";
  if (BINARY_EXT.has(extension(p))) return "binary";
  // A NUL byte near the start marks a binary file. Look before the size check, so a large binary file is not
  // reported as text that is too large to scan.
  if (content.slice(0, BINARY_SNIFF_CHARS).indexOf("\u0000") !== -1) return "binary";
  if (content.length > MAX_FILE_CHARS) return "too-large";
  if (content.indexOf("\u0000") !== -1) return "binary";
  if (DATA_EXT.has(extension(p))) return "data";
  if (looksLikeReport(p, content)) return "report";
  if (!opts.includeDocs && classifyPath(p) === "docs") return "docs";
  return null;
}

/** Extensions of files that mostly hold data. Some hold settings (package.json, config.json), so they are read, last. */
const MOSTLY_DATA_EXT = new Set(["json", "jsonl", "ndjson", "json5", "csv", "tsv", "xml", "html", "htm", "svg", "snap", "har", "sql", "txt", "log", "po", "xlf"]);

/**
 * The order to read a project's files in, so that a scan cut short by a size cap has read the code first: every file
 * that is not mostly data, then data files, those nearest the top folder first. A repo can hold 200,000 saved JSON
 * files in front of its code. Order within each group stays as given.
 */
export function readOrder(paths: readonly string[]): string[] {
  const code: string[] = [];
  const data: Array<{ p: string; depth: number }> = [];
  for (const p of paths) {
    if (MOSTLY_DATA_EXT.has(extension(basename(p)))) data.push({ p, depth: p.split("/").length });
    else code.push(p);
  }
  data.sort((a, b) => a.depth - b.depth);
  return [...code, ...data.map((d) => d.p)];
}
