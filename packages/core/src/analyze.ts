// Per-file analysis shared by scan() and planFixes(): matches, findings and fix intents.
import type { BreakEvent, FileContext, Finding, ManualStep, TextEdit, VirtualFile } from "./contract.js";
import {
  CodeFile,
  EXAMPLE_TEXT,
  displayText,
  type Lang,
  RESPONSE_TEXT,
  type Role,
  SETTING_CUE,
  i18nValueAt,
  isProseAround,
  isStrongRole,
  lineEndOf,
  lineStartOf,
  looksLikeModelName,
  markupRole,
} from "./code.js";
import {
  type ConfigCtx,
  configComment,
  envCtx,
  genericModelish,
  genericRisky,
  iniCtx,
  yamlBlockAt,
  yamlCtx,
  yamlDocKeyAt,
  yamlRecordAt,
  yamlRecordText,
} from "./config.js";
import { daysBetween } from "./dates.js";
import {
  type DataKind,
  fileDataKind,
  inRegions,
  liveJudge,
  livePath,
  looksLikeBatchInput,
  rustTestRegions,
  jsTestFile,
} from "./kinds.js";
import { type Bracket, type Lexed, type StrTok, isIdentChar, lex, lexSpecFor } from "./lex.js";
import { type EndpointMatch, type ModelIndex, type ModelMatch, isGenericId } from "./match.js";
import { notebookCells } from "./notebook.js";
import { AZURE_DEPLOY_FILE, defaultModelName, distinctName, envDefault, envSet, jsonSettingsFile, modelCallee, pinnedVersions, requestShape, usedInString, usesProvider } from "./evidence.js";
import { MAX_LINE_CHARS, basename, classifyPath, extension, looksMinified, normalizePath, skipReason } from "./paths.js";
import {
  CHECK_NOTE,
  type Need,
  type Plan,
  type PlanCtx,
  SPECIAL_WHERE,
  type Syntax,
  TEST_TIER_NOTE,
  TEST_TIER_NOTE_INTEGRATION,
  type Target,
  checkPlan,
  checkUsePlan,
  liveDefaultPlan,
  liveTestPlan,
  planCode,
  planConfig,
  planGeneric,
  preamble,
  specialPlan,
  testDataPlan,
  testTierPlan,
} from "./plan.js";
import {
  LUNA_DOCS_URL,
  LUNA_MODEL,
  OVERRIDE_RULES,
  RULE,
  STEP,
  azureMaybeMessage,
  azureEndpointMessage,
  azureMessage,
  azureVersionMessage,
  customEndpointMessage,
  endpointMessage,
  fineTuneMessage,
  serviceMessage,
  hasLunaRule,
  localRuntimeMessage,
  mixedAzureMessage,
  modelMessage,
  otherSdkEndpointMessage,
  plainVersions,
  platformEarlierNote,
  platformLabel,
  platformNoteMessage,
  priceInfoMessage,
  priceMessage,
  redirectOf,
  riskMessage,
  routeListMessage,
  severityFor,
} from "./rules.js";
import { GO_MODEL_CONSTANTS, JAVA_MODEL_CONSTANTS } from "./sdkconst.js";
import { applyDefaults, sqlDefaultAt, sqlDefaults } from "./sql.js";

export interface AnalyzeOptions {
  today: string;
  withinDays?: number;
  override?: string;
  /** FixOptions.swapModelOnly */
  swapModelOnly?: boolean;
  /** every project file, for checks that look across files */
  project?: Project;
  /** only run the event detect rules (a docs file that a rule names, such as runtime.txt) */
  detectOnly?: boolean;
}

export interface Intent {
  key: string;
  file: string;
  edits: TextEdit[];
  manual: ManualStep[];
  /** SDK features the edits rely on */
  needs?: Need[];
}

export interface FileAnalysis {
  findings: Finding[];
  intents: Intent[];
}

export class LineIndex {
  readonly starts: number[] = [0];
  constructor(readonly text: string) {
    for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) this.starts.push(i + 1);
  }
  /** 0-based line index */
  lineIndex(pos: number): number {
    const a = this.starts;
    let lo = 0;
    let hi = a.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (a[mid]! <= pos) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }
  line(pos: number): number {
    return this.lineIndex(pos) + 1;
  }
  column(pos: number): number {
    return pos - this.starts[this.lineIndex(pos)]! + 1;
  }
  lineLength(pos: number): number {
    const i = this.lineIndex(pos);
    const s = this.starts[i]!;
    let e = i + 1 < this.starts.length ? this.starts[i + 1]! - 1 : this.text.length;
    if (e > s && this.text.charCodeAt(e - 1) === 13) e--;
    return e - s;
  }
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The migrations folder a path sits in and its entry right under that folder, or undefined. */
function migrationUnit(p: string): { key: string; unit: string } | undefined {
  const segs = p.split("/");
  for (let i = segs.length - 2; i >= 0; i--) {
    if (!/^(?:migrations?|migrate)$/.test(segs[i]!)) continue;
    const unit = segs[i + 1]!;
    if (/^[_.]/.test(unit)) return undefined;
    return { key: `${segs.slice(0, i + 1).join("/")}\u0000${extension(p)}`, unit };
  }
  return undefined;
}

/** Major version of a dependency range; tags and workspace links count as current (a high number). */
function majorOf(range: unknown): number {
  if (typeof range !== "string") return -1;
  const r = range.trim();
  if (!r || /^(?:workspace:|link:|file:|portal:|catalog:|\*|x$|latest|next|canary|beta|alpha|rc)/i.test(r)) return 99;
  const m = /(\d+)/.exec(r.replace(/^npm:[^@]+@/, ""));
  return m ? Number(m[1]) : -1;
}

/** Versions of `ai` and `@ai-sdk/openai` a package.json declares, or undefined when it names neither. */
function aiSdkVersions(text: string): { ai: number; openai: number } | undefined {
  let pkg: unknown;
  try {
    pkg = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!pkg || typeof pkg !== "object") return undefined;
  let ai: unknown;
  let openai: unknown;
  for (const k of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
    const deps = (pkg as Record<string, unknown>)[k];
    if (!deps || typeof deps !== "object") continue;
    ai ??= (deps as Record<string, unknown>).ai;
    openai ??= (deps as Record<string, unknown>)["@ai-sdk/openai"];
  }
  if (ai === undefined && openai === undefined) return undefined;
  return { ai: majorOf(ai), openai: majorOf(openai) };
}

/** Project files that other checks look into (imports of an exported constant). */
/** Files longer than this are data or build output: they say nothing about where a setting is read. */
const MAX_NAMES_CHARS = 600_000;

export class Project {
  private readonly code: VirtualFile[];
  private readonly cache = new Map<string, string | undefined>();
  /** files that import each module, found once per module */
  private readonly importers = new Map<string, VirtualFile[]>();
  /** every path, normalised, for checks on neighbours */
  private readonly paths: string[];
  /** the last file name, by folder and extension */
  private newest?: Map<string, string>;
  /** migration files by migrations folder and extension, with their text */
  private readonly migrations = new Map<string, Array<{ unit: string; path: string; content: string }>>();
  /** the last column default per migrations folder: "table.column" -> where it is set */
  private readonly lastDefaults = new Map<string, Map<string, { path: string; start: number }>>();
  /** column defaults of each migration file that has been asked about */
  private readonly ownDefaults = new Map<string, ReturnType<typeof sqlDefaults>>();
  /** package.json text by folder ("" for the root) */
  private readonly packages = new Map<string, string>();
  private readonly aiSdkCache = new Map<string, boolean>();
  /** the text of files that deploy Azure models */
  private readonly deploys: string[] = [];
  constructor(files: VirtualFile[]) {
    this.code = files.filter(
      (f) => typeof f.content === "string" && /\.(?:py|pyi|[cm]?[jt]sx?)$/i.test(f.path) && skipReason(f.path, f.content, {}) === null,
    );
    this.paths = files.map((f) => normalizePath(f.path));
    for (const f of files) {
      if (typeof f.content !== "string") continue;
      const p = normalizePath(f.path);
      if (AZURE_DEPLOY_FILE.test(p) && f.content.length < MAX_NAMES_CHARS && /cognitive|azure/i.test(f.content) && /version/i.test(f.content)) this.deploys.push(f.content);
      const u = migrationUnit(p);
      if (u) {
        let list = this.migrations.get(u.key);
        if (!list) this.migrations.set(u.key, (list = []));
        list.push({ unit: u.unit, path: p, content: f.content });
      }
      if (basename(p) === "package.json" && !/(?:^|\/)node_modules\//.test(p)) this.packages.set(p.slice(0, Math.max(0, p.lastIndexOf("/"))), f.content);
    }
  }

  /**
   * True when `pos` sits in a SQL column default that no later migration in the same folder sets again or removes:
   * the live default, even in a migration that has already run. Migrations are read in name order.
   */
  liveSqlDefault(path: string, text: string, pos: number): boolean {
    const p = normalizePath(path);
    const u = migrationUnit(p);
    if (!u) return false;
    let mine = this.ownDefaults.get(p);
    if (!mine) this.ownDefaults.set(p, (mine = sqlDefaults(text)));
    const own = sqlDefaultAt(mine, pos);
    if (!own) return false;
    let last = this.lastDefaults.get(u.key);
    if (!last) {
      last = new Map();
      const list = [...(this.migrations.get(u.key) ?? [])].sort((a, b) => (a.unit < b.unit ? -1 : a.unit > b.unit ? 1 : a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
      for (const f of list) applyDefaults(last, sqlDefaults(f.content), (d) => ({ path: f.path, start: d.start }));
      this.lastDefaults.set(u.key, last);
    }
    const hit = last.get(own.key);
    return !!hit && hit.path === p && hit.start === own.start;
  }

  /**
   * True when the Vercel AI SDK that the nearest package.json declares sends openai("id") to the Responses API:
   * @ai-sdk/openai 2 or later, or with no @ai-sdk/openai listed, ai 5 or later (AI SDK 5 made Responses the default).
   * The nearest package.json that names either package decides. workspace:, link:, file:, *, latest and other tags
   * count as current.
   */
  aiSdkResponses(path: string): boolean {
    const p = normalizePath(path);
    let dir = p.slice(0, Math.max(0, p.lastIndexOf("/")));
    const hit = this.aiSdkCache.get(dir);
    if (hit !== undefined) return hit;
    const start = dir;
    let out = false;
    for (;;) {
      const text = this.packages.get(dir);
      const v = text === undefined ? undefined : aiSdkVersions(text);
      if (v) {
        // The provider package decides how openai("id") calls: @ai-sdk/openai 2 came with AI SDK 5.
        out = v.openai >= 0 ? v.openai >= 2 : v.ai >= 5;
        break;
      }
      if (!dir) break;
      dir = dir.includes("/") ? dir.slice(0, dir.lastIndexOf("/")) : "";
    }
    this.aiSdkCache.set(start, out);
    return out;
  }
  /**
   * True when no migration in the same migrations folder sorts after this one. A migration is the entry right under
   * the folder: a file (0002_add.py, 20240108_x.sql) or a folder of one (Prisma: 20240108_init/migration.sql).
   * Names that start with "_" or "." (__init__.py) are not migrations.
   */
  newestSibling(path: string): boolean {
    if (!this.newest) {
      this.newest = new Map();
      for (const p of this.paths) {
        const u = migrationUnit(p);
        if (!u) continue;
        const cur = this.newest.get(u.key);
        if (cur === undefined || u.unit > cur) this.newest.set(u.key, u.unit);
      }
    }
    const u = migrationUnit(normalizePath(path));
    return !u || (this.newest.get(u.key) ?? u.unit) <= u.unit;
  }
  /** Names used in non-test files that call a model provider, each with the files it is in (two are enough). */
  private providerNames?: Map<string, string[]>;
  /** Another file reads a setting by this name and calls a model provider. */
  readWithProvider(name: string, path: string): boolean {
    if (!this.providerNames) {
      this.providerNames = new Map();
      for (const f of this.code) {
        const p = normalizePath(f.path);
        if (classifyPath(p) === "test" || f.content.length > MAX_NAMES_CHARS || !usesProvider(f.content, /\.pyi?$/i.test(p) ? "python" : "js")) continue;
        for (const w of new Set(f.content.match(/[A-Za-z_$][\w$]{7,}/g))) {
          const at = this.providerNames.get(w);
          if (!at) this.providerNames.set(w, [p]);
          else if (at.length < 2) at.push(p);
        }
      }
    }
    return this.providerNames.get(name)?.some((p) => p !== normalizePath(path)) ?? false;
  }

  private readonly pins = new Map<string, string[]>();
  /** The versions of an Azure model that the project's deployment files pin (Bicep, Terraform, ARM, scripts). */
  azureVersions(model: string): string[] {
    let v = this.pins.get(model);
    if (!v) this.pins.set(model, (v = [...new Set(this.deploys.flatMap((t) => pinnedVersions(t, model)))].sort()));
    return v;
  }

  /** Another file that imports `name` from the module at `path`. */
  importerOf(path: string, name: string): string | undefined {
    const key = `${path}\u0000${name}`;
    if (this.cache.has(key)) return this.cache.get(key);
    const mod = escapeRe(basename(path).replace(/\.[^.]+$/, ""));
    const base = escapeRe(name.replace(/^(?:self|this)\./, ""));
    const word = new RegExp(`(?<![\\w$])${base}(?![\\w$])`);
    let importers = this.importers.get(path);
    if (!importers) {
      const imp = new RegExp(
        `\\bfrom\\s+[\\w.]*\\b${mod}\\s+import\\b|\\bimport\\s+[\\w.]*\\b${mod}\\b|\\bfrom\\s*["'][^"']*\\b${mod}(?:\\.[cm]?[jt]sx?)?["']|require\\s*\\(\\s*["'][^"']*\\b${mod}(?:\\.[cm]?[jt]sx?)?["']`,
      );
      importers = this.code.filter((f) => f.path !== path && imp.test(f.content));
      this.importers.set(path, importers);
    }
    let found: string | undefined;
    for (const f of importers) {
      if (word.test(f.content)) {
        found = f.path;
        break;
      }
    }
    this.cache.set(key, found);
    return found;
  }
}

// ---------------------------------------------------------------- Azure and provider choice

/**
 * Code that builds an Azure OpenAI client or deploys an Azure model. Only this makes a whole file talk to Azure: a file
 * that merely names Azure (an env variable, a provider list, a help string) does not.
 */
const AZURE_CODE =
  /\bimport\b[^\n;]*\b(?:Async)?Azure(?:Chat)?OpenAI\w*\b|(?<![\w$.])(?:Async)?AzureOpenAI\w*\s*\(|(?<![\w$.])AzureChatOpenAI\s*\(|(?<![\w$.])AzureAI\w*(?:Completions|Chat)\w*Model\s*\(|\bnew\s+AzureOpenAI\b|\bcreateAzure\s*\(|["'`]@ai-sdk\/azure["'`]|\bazure\.ai\.(?:inference|agents|projects)\b|["'`]@azure-rest\/ai-inference["'`]|["'`]@azure\/(?:openai|ai-agents|ai-projects)["'`]|\bAzureKeyCredential\s*\(|\bapi_type\s*[=:]\s*["']azure/g;
/** Matches of AZURE_CODE that are only signs when written as code (not inside a string). */
const AZURE_CALL = /^(?:(?:Async)?Azure|new|create|AzureKey|api_type|import)/;
/** Other languages: Azure SDK names and hosts. */
const AZURE_OTHER =
  /\bAzureOpenAI(?:Client)?\b|\bazopenai\b|\bAzureKeyCredential\b|\bopenai\.azure\.com\b|\bcognitiveservices\.azure\.com\b|\bservices\.ai\.azure\.com\b|\bazurerm_cognitive_(?:deployment|account)\b|\bcognitive_deployments\b|\bavm-res-cognitiveservices-account\b|\bMicrosoft\.CognitiveServices\b/g;
const OPENAI_FILE =
  /(?<![\w$.])(?:Async)?OpenAI\s*\(|(?<![\w$.])OpenAI(?:Chat|Responses)\s*\(|\bnew\s+OpenAI\b|\bcreateOpenAI\b|@ai-sdk\/openai|api\.openai\.com|(?<![\w$])ChatOpenAI\b|\bOPENAI_API_KEY\b|\bOPENAI_MODEL\b/;
/** .env files: a set Azure variable, and a set OpenAI key. */
const ENV_AZURE = /^[ \t]*(?:export[ \t]+)?AZURE_[A-Z0-9_]*[ \t]*=[ \t]*["']?[^\s"'#]/m;
const ENV_OPENAI = /^[ \t]*(?:export[ \t]+)?OPENAI_API_KEY[ \t]*=[ \t]*["']?[^\s"'#]/m;

/** True when a match of `re` sits outside comments (and, for calls, outside strings) of the lexed file. */
function codeSign(text: string, re: RegExp, getL: () => Lexed | undefined, callOnly: RegExp | null): boolean {
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const L = getL();
    if (!L) return true;
    if (L.inComment(m.index)) continue;
    if (callOnly && callOnly.test(m[0]) && L.stringAt(m.index)) continue;
    return true;
  }
  return false;
}

/** Keys that put an object or call on Azure, and keys whose value names the provider or the host. */
const AZURE_ENTRY_KEY = /azure|^(?:deployment|deployment_?name|deploymentName|deployment_?id|deploymentId)$/i;
const PROVIDER_KEY = /^(?:provider|providerName|provider_name|llm_provider|type|api_?type|apiType|platform|vendor)$/;
const HOST_KEY = /^(?:base_?url|baseURL|baseUrl|api_?base|apiBase|endpoint|url|host)$/;
const AZURE_HOST = /(?:openai\.azure\.com|cognitiveservices\.azure\.com|services\.ai\.azure\.com|azure-api\.net)/i;
const OTHER_PROVIDER = /^["'`]?(?:openai|anthropic|claude|google|gemini|vertex(?:_?ai)?|bedrock|aws|mistral|groq|ollama|deepseek|xai|grok|together|openrouter|cohere|fireworks|perplexity)\b/i;

/**
 * What the code around a value says about its provider: a Mode, or "azure?" when the only Azure sign is another
 * entry of the same object or call (an azureEndpoint next to a model). That is proof enough for OpenAI's models, which
 * Azure serves under the same names, but not for another maker's model.
 */
type BlockMode = Mode | "azure?";

/**
 * Azure or another provider from the object or call around a position, innermost first: an Azure key
 * (azure_deployment, AZURE_OPENAI_ENDPOINT, deploymentName, api_version), an Azure host, or a provider or host key
 * that names another provider. Null when nothing around the value says.
 */
function blockProvider(c: CodeFile, pos: number): BlockMode | null {
  let b = c.L.enclosing(pos);
  for (let depth = 0; b && depth < 6; depth++, b = b.parent ?? undefined) {
    if (b.ch === "[") continue;
    if (b.ch === "{" && c.isBlock(b)) break;
    const v = providerOf(c, b, pos);
    if (v) return v;
  }
  return null;
}

/** A key that is the name of a provider other than Azure: { "openai": [...], "anthropic": {...} }. */
const OTHER_PROVIDER_KEY = /^(?:openai|anthropic|claude|google|gemini|vertex(?:_?ai)?|bedrock|aws|mistral|groq|ollama|deepseek|xai|grok|together|openrouter|cohere|fireworks|perplexity)$/i;
const PROVIDER_WORDS = new Set(["openai", "anthropic", "claude", "google", "gemini", "vertex", "bedrock", "mistral", "groq", "ollama", "deepseek", "xai", "grok", "together", "openrouter", "cohere", "fireworks", "perplexity"]);

/**
 * A key whose first word names a provider other than Azure: AnthropicModelPref, anthropic_model, GEMINI_MODEL,
 * OpenAiModelPref. The value is that provider's setting, whatever else the object holds.
 */
function namesOtherProvider(k: string): boolean {
  // Deployments and engines are Azure's words: openai_deployment_name names an Azure deployment.
  if (/azure|deploy|engine/i.test(k)) return false;
  const words = k
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const first = words[0] === "open" && words[1] === "ai" ? "openai" : words[0];
  return first !== undefined && PROVIDER_WORDS.has(first);
}

/**
 * What one object or call says about the provider of the value at `pos`. The entry that holds the value counts by its
 * key (`"azure": [...]`, `azure_deployment="gpt-4o"`, `"openai": [...]`). Other entries count only when their value is
 * a plain value, not a nested list or object: a sibling `"azure": [...]` list is another branch of a provider map.
 */
function providerOf(c: CodeFile, br: Bracket, pos: number): BlockMode | null {
  const py = c.lang === "python";
  const entries = c.entries(br, br.ch === "(" ? (py ? "py-call" : "js-call") : py ? "py-dict" : "js-object");
  const holder = entries.find((e) => e.start <= pos && pos < e.end);
  return c.cached(`provider\u0000${br.open}\u0000${holder?.index ?? -1}`, (): BlockMode | null => {
    // The key that holds the value names its provider: AnthropicModelPref is Anthropic's, wherever it sits.
    if (holder?.key && !AZURE_ENTRY_KEY.test(holder.key) && namesOtherProvider(holder.key)) return "openai";
    let azure = false;
    /** an Azure sign that names the line's own route (its key, a provider value, an Azure host), not a sibling key */
    let azureSure = false;
    let other = false;
    for (const e of entries) {
      const k = e.key;
      if (!k) continue;
      if (e === holder) {
        if (AZURE_ENTRY_KEY.test(k)) azure = azureSure = true;
        else if (OTHER_PROVIDER_KEY.test(k)) other = true;
        continue;
      }
      const v = c.valueText(e).trim();
      if (/^[[{(]/.test(v)) continue;
      if (AZURE_ENTRY_KEY.test(k) || /\bAZURE_[A-Z0-9_]+/.test(v)) azure = true;
      else if (PROVIDER_KEY.test(k)) {
        if (/^["'`]azure/i.test(v)) azure = azureSure = true;
        else if (OTHER_PROVIDER.test(v)) other = true;
      } else if (HOST_KEY.test(k) && /^["'`]?[a-z][\w+.-]*:\/\//i.test(v)) {
        if (AZURE_HOST.test(v)) azure = azureSure = true;
        else other = true;
      }
    }
    if (azure && other) return "unclear";
    return azure ? (azureSure ? "azure" : "azure?") : other ? "openai" : null;
  });
}

/** OpenAI SDK clients, including a renamed import: new OpenAI(...), AsyncOpenAI(...), new OpenAIApi(...), createOpenAI(...). */
const OPENAI_CLIENT = /(?<![\w$.])(?:new\s+)?(?:(?:Async)?OpenAI(?:Api)?|createOpenAI)\s*\(/g;
/** A base URL key in a client's options. */
const BASE_URL_KEY = /\b(?:base_?url|baseURL|baseUrl|api_base)["']?\s*[=:]\s*/g;
/** Environment variables that hold OpenAI's own base URL, which point at api.openai.com unless someone changes them. */
const OPENAI_BASE_VAR = /^OPENAI_(?:API_)?(?:BASE(?:_URL)?|URL|HOST|ENDPOINT)$/;
const LOCAL_HOST = /["'`]https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|host\.docker\.internal)(?=[:/"'`])/;
const ENV_NAME_READ =
  /process\s*\.\s*env\s*(?:\.\s*([A-Za-z_]\w*)|\[\s*["'`](\w+)["'`])|(?:os\s*\.\s*)?getenv\s*\(\s*["'](\w+)["']|os\s*\.\s*environ(?:\s*\.\s*get\s*\(|\s*\[)\s*["'](\w+)["']/;

/**
 * Terraform and Bicep: the `name` of a deployment whose `model`, a few lines below, has the same name. Not the `name`
 * inside the model block itself.
 */
function deploymentLabel(text: string, start: number, end: number, model: string): boolean {
  if (!/^\s*name\s*[=:]\s*$/.test(text.slice(lineStartOf(text, start), start))) return false;
  if (/\bmodel\s*[:=]?\s*\{[^{}]*$/.test(text.slice(Math.max(0, start - 300), start))) return false;
  const below = text.slice(end, end + 700).split("\n").slice(1, 16).join("\n");
  const m = /\bmodel\s*(?:[:=]\s*["']([^"'\n]+)["']|[:=]?\s*\{[^{}]*?\bname\s*[=:]\s*["']([^"'\n]+)["'])/.exec(below);
  return !!m && (m[1] ?? m[2]) === model;
}

/**
 * When every OpenAI client in the file is built with a custom endpoint, a short description of it ("the base URL comes
 * from TTS_ENDPOINT", "a local server at localhost"); otherwise undefined. A client with no base URL, OpenAI's own
 * host, OpenAI's own base URL variable, or a base URL Breakdate cannot read (a plain variable) is not custom.
 */
function customEndpointOf(text: string, c: CodeFile): string | undefined {
  OPENAI_CLIENT.lastIndex = 0;
  let found: string | undefined;
  // openai.base_url = "http://localhost:3040/v1/": every call of the module-level client goes there.
  const set = c.lang === "python" ? /^[ \t]*openai\.(?:base_url|api_base)[ \t]*=[ \t]*["']https?:\/\/([^/"'\s]+)/m.exec(text) : null;
  if (set && !c.L.stringAt(set.index) && !ROUTES_TO_OPENAI.test(set[1]!) && !AZURE_HOST.test(set[1]!)) return `the base URL is ${set[1]}`;
  if (c.lang === "python" && /^[ \t]*(?:from|import)[ \t]+g4f\b/m.test(text) && !OPENAI_FILE.test(text)) return "the client is g4f's";
  let m: RegExpExecArray | null;
  while ((m = OPENAI_CLIENT.exec(text))) {
    if (c.L.inComment(m.index) || c.L.stringAt(m.index)) continue;
    const br = c.L.brByOpen.get(m.index + m[0].length - 1);
    if (!br) return undefined;
    const args = text.slice(br.open + 1, br.close);
    BASE_URL_KEY.lastIndex = 0;
    const k = BASE_URL_KEY.exec(args);
    if (!k) return undefined;
    // The value: up to the next key, on this line or a later one.
    let value = args.slice(k.index + k[0].length, k.index + k[0].length + 300);
    const cut = /,\s*["']?[A-Za-z_$][\w$]*["']?\s*[:=](?!=)|\n\s*["']?[A-Za-z_$][\w$]*["']?\s*[:=](?!=)/.exec(value);
    if (cut) value = value.slice(0, cut.index);
    value = value.replace(/[\s,})\]]+$/, "");
    // One step back through a name: baseURL: this.endpoint, where this.endpoint = process.env.X.
    const ref = /^\s*((?:this\.|self\.)?[A-Za-z_$][\w$]*)\s*$/.exec(value);
    if (ref) {
      const n = ref[1]!.replace(/^(?:this|self)\./, "").replace(/\$/g, "\\$");
      const def = new RegExp(`(?<![\\w$.])(?:(?:const|let|var)\\s+)?(?:this\\.|self\\.)?${n}\\s*(?::[^=\\n]*)?=(?!=)\\s*([^\\n;]+)`).exec(text);
      if (def) value = def[1]!;
    }
    if (/api\.openai\.com/.test(value)) return undefined;
    const local = LOCAL_HOST.exec(value);
    if (local) {
      found ??= `a local server at ${local[1]}`;
      continue;
    }
    const env = ENV_NAME_READ.exec(value);
    const name = env ? (env[1] ?? env[2] ?? env[3] ?? env[4]) : undefined;
    if (!name || OPENAI_BASE_VAR.test(name)) return undefined;
    found ??= `the base URL comes from ${name}`;
  }
  return found;
}

/** OpenAI model names that other vendors' OpenAI-compatible speech APIs reuse for their own models. */
const REUSED_NAME = /^(?:tts-1(?:-hd)?|whisper-1)$/;
/** Hosts that pass a request on to OpenAI: OpenAI, Azure and model routers. */
const ROUTES_TO_OPENAI = /(?:^|\.)(?:openai\.com|azure\.com|openrouter\.ai|portkey\.ai|helicone\.ai|cloudflare\.com|vercel\.(?:sh|ai|app)|aimlapi\.com|cometapi\.com|requesty\.ai)$|litellm/i;

/**
 * The host written as the base URL next to the model, in the same parameter list, call or object
 * (model_id: str = "tts-1", base_url: str = "https://tts.example.ai"), when it is not one that routes to OpenAI.
 */
function siblingHost(c: CodeFile, text: string, pos: number): string | undefined {
  const b = c.L.enclosing(pos);
  if (!b || b.close < 0 || b.close - b.open > 4000 || (b.ch === "{" && c.isBlock(b))) return undefined;
  const m = /\b(?:base_?url|baseURL|baseUrl|api_?base|apiBase|endpoint)["']?\s*(?::[^=,\n"'`]*)?[:=]\s*["'`]https?:\/\/([\w.-]+)/.exec(text.slice(b.open, b.close));
  if (!m || c.L.inComment(b.open + m.index)) return undefined;
  return ROUTES_TO_OPENAI.test(m[1]!) || /^(?:localhost|[\d.]+)$/.test(m[1]!) ? undefined : m[1];
}

/** Cloud platforms that resell models with their own dates. */
const PLATFORMS = new Set(["google-vertex", "aws-bedrock", "azure-openai"]);
const PROVIDER_HINTS: Array<[provider: string, re: RegExp, firstParty: boolean]> = [
  [
    "google-vertex",
    /vertexai|aiplatform|@google-cloud\/vertexai|ChatVertexAI|@ai-sdk\/google-vertex|\bcreateVertex\b|["'`]vertex_ai(?:_beta)?\/|llama_index\.llms\.vertex\b|GOOGLE_GENAI_USE_VERTEXAI|AnthropicVertex|@anthropic-ai\/vertex-sdk|anthropic\[vertex\]|\b(?:location|region)["']?\s*[=:]\s*["'](?:us|europe|asia|australia|northamerica|southamerica|me|africa)-[a-z]+\d+["']/i,
    false,
  ],
  ["aws-bedrock", /bedrock|boto3/i, false],
  [
    "google",
    /google\.generativeai|google-generativeai|@google\/generative-ai|@google\/genai|from\s+google\s+import\s+genai|generativelanguage\.googleapis\.com|GEMINI_API_KEY|ChatGoogleGenerativeAI|@ai-sdk\/google["']|\bcreateGoogleGenerativeAI\b|["'`]gemini\//,
    true,
  ],
  [
    "anthropic",
    /\bimport\s+anthropic\b|\bfrom\s+anthropic\b|@anthropic-ai\/sdk|@ai-sdk\/anthropic|\bChatAnthropic\b|\bcreateAnthropic\b|ANTHROPIC_API_KEY|api\.anthropic\.com|["'`]anthropic\//,
    true,
  ],
  ["mistral", /mistralai|@mistralai\/|MISTRAL_API_KEY|api\.mistral\.ai/, true],
  ["openai", OPENAI_FILE, true],
];

interface Hints {
  providers: Set<string>;
  /** the file calls a model maker's own API (OpenAI, Anthropic, Gemini API, Mistral) */
  firstParty: boolean;
}

function fileHints(text: string): Hints {
  const providers = new Set<string>();
  let firstParty = false;
  for (const [p, re, fp] of PROVIDER_HINTS) {
    if (re.test(text)) {
      providers.add(p);
      if (fp) firstParty = true;
    }
  }
  return { providers, firstParty };
}

/** Where a line's model goes: Azure, OpenAI (or another non-Azure provider), or unclear in a file that uses both. */
export type Mode = "azure" | "openai" | "unclear";

export interface Selection {
  events: BreakEvent[];
  /** Azure line with no Azure row: OpenAI's date is shown, with a note */
  azureDiffers?: boolean;
  /** unclear line, model only Azure lists and not one of OpenAI's: the Azure date is shown as info only */
  azureMaybe?: boolean;
  /** unclear line: both sides, for the note */
  mixed?: { openai?: BreakEvent; azure?: BreakEvent };
  /** the date is a cloud platform's and the file does not say it uses that platform */
  platform?: string;
  /** only a cloud platform lists the model, and nothing here shows that platform: the date is a note */
  platformOnly?: boolean;
  /** a platform with no sign here retires the model before the maker does: named in the message */
  earlier?: BreakEvent;
}

function bestPerKind(pool: BreakEvent[]): BreakEvent[] {
  const best = new Map<string, BreakEvent>();
  for (const e of pool) {
    const cur = best.get(e.kind);
    if (
      !cur ||
      (e.confidence === "official" && cur.confidence !== "official") ||
      (e.confidence === cur.confidence && (e.date < cur.date || (e.date === cur.date && e.id < cur.id)))
    ) {
      best.set(e.kind, e);
    }
  }
  return [...best.values()];
}

function pickNonAzure(non: BreakEvent[], hints: Hints): { events: BreakEvent[]; platform?: string; platformOnly?: boolean; earlier?: BreakEvent } {
  let pool = non;
  // A platform's date (Vertex AI, Bedrock) does not apply to code that calls the maker's own API.
  if (hints.firstParty) pool = pool.filter((e) => !PLATFORMS.has(e.provider) || hints.providers.has(e.provider));
  const hinted = pool.filter((e) => hints.providers.has(e.provider));
  let earlier: BreakEvent | undefined;
  let platformOnly = false;
  if (hinted.length) pool = hinted;
  else {
    // Nothing names a provider of this model. A platform's date needs a sign of that platform: the maker's date wins,
    // and a platform that is the only one to list the model gives a note.
    const firm = pool.filter((e) => !PLATFORMS.has(e.provider));
    const plat = pool.filter((e) => PLATFORMS.has(e.provider));
    if (firm.length && plat.length) {
      const f = bestPerKind(firm).find((e) => e.kind === "model-retirement");
      const pe = bestPerKind(plat).find((e) => e.kind === "model-retirement");
      if (f && pe && pe.date < f.date) earlier = pe;
      pool = firm;
    } else if (plat.length) platformOnly = true;
  }
  const events = bestPerKind(pool);
  const first = events.find((e) => e.kind === "model-retirement") ?? events[0];
  const platform = first && PLATFORMS.has(first.provider) && !hints.providers.has(first.provider) ? platformLabel(first.provider) : undefined;
  const out: { events: BreakEvent[]; platform?: string; platformOnly?: boolean; earlier?: BreakEvent } = { events };
  if (platform) out.platform = platform;
  if (platformOnly && platform) out.platformOnly = true;
  if (earlier) out.earlier = earlier;
  return out;
}

/**
 * One event per kind for a model. Azure lines use Azure rows (or OpenAI's with a note when Azure has none).
 * Other lines never use Azure rows. Unclear lines show the earlier of the two dates, with a note naming both.
 */
export function selectEvents(idx: ModelIndex, model: string, mode: Mode, hints: Hints = { providers: new Set(), firstParty: false }): Selection {
  const all = idx.byModel.get(model) ?? [];
  const az = all.filter((e) => e.provider === "azure-openai");
  const non = all.filter((e) => e.provider !== "azure-openai");
  if (mode === "azure") {
    if (az.length) return { events: bestPerKind(az) };
    const sel = pickNonAzure(non, hints);
    return { events: sel.events, azureDiffers: non.some((e) => e.provider === "openai") };
  }
  const sel = pickNonAzure(non, hints);
  if (mode === "openai") return sel;
  const a = bestPerKind(az);
  const o = sel.events;
  // Azure also resells other makers' models (Claude, DeepSeek, Grok, Phi). In a file that calls both OpenAI and
  // Azure, an Azure date only applies to such a model if the line goes to Azure, which the file does not say.
  // Only Azure lists the model (Claude, DeepSeek or Phi on Foundry, gpt-6-luna, model-router): its date applies only if
  // the line goes to Azure, which an unclear line does not show. Never a break.
  if (!o.length) return a.length ? { events: a, azureMaybe: true } : sel;
  if (!openaiFamily(all, model)) return sel;
  const oModel = o.find((e) => e.kind === "model-retirement");
  const aModel = a.find((e) => e.kind === "model-retirement");
  const mixed = { openai: oModel, azure: aModel };
  if (!a.length) return { events: o, mixed };
  if (!o.length) return { events: a, mixed };
  const byKind = new Map<string, BreakEvent>();
  for (const e of [...o, ...a]) {
    const cur = byKind.get(e.kind);
    if (!cur || e.date < cur.date || (e.date === cur.date && e.provider !== "azure-openai")) byKind.set(e.kind, e);
  }
  return { events: [...byKind.values()], mixed };
}

/** The match is a segment of a path or URL: a slash or backslash right before or after it. */
function inPath(text: string, m: ModelMatch): boolean {
  const b = text.charCodeAt(m.start - 1);
  const a = text.charCodeAt(m.end);
  return b === 47 || b === 92 || a === 47 || a === 92;
}

/** OpenAI's own models, which Azure OpenAI also serves under the same names. */
const OPENAI_NAMES = /^(?:gpt-|o\d(?:-|$)|chatgpt-|text-|davinci|babbage|curie|dall-e|tts-|whisper|codex|computer-use|omni-moderation|sora|model-router)/i;

function openaiFamily(rows: readonly BreakEvent[], model: string): boolean {
  return rows.some((e) => e.provider === "openai") || OPENAI_NAMES.test(model);
}

/**
 * Where a prefix right before the ID sends it. "azure/", "azure_ai/", "azure:" and Azure URL paths
 * (".../deployments/gpt-4o") go to Azure. Any other prefix ("openai/", "openai:", "deepseek-ai/", "models/") names
 * another provider or a path, never an Azure deployment.
 */
function prefixMode(text: string, start: number): Mode | null {
  const c = text.charCodeAt(start - 1);
  if (c === 58) {
    // "openai:gpt-4o" (Pydantic AI, LiteLLM-style provider strings) or "azure:gpt-4o"; "ft:" is a fine-tune, not a provider
    const m = /(?:^|[^\w.:-])([A-Za-z][\w-]*):$/.exec(text.slice(Math.max(0, start - 32), start));
    if (!m) return null;
    if (/^(?:azure|azure_ai|azure-openai|azure_openai)$/i.test(m[1]!)) return "azure";
    return /^(?:openai|anthropic|google|google-gla|google-vertex|gemini|vertex|vertex_ai|vertexai|bedrock|mistral|groq|ollama|deepseek|xai|together|openrouter|cohere|fireworks|litellm)$/i.test(m[1]!)
      ? "openai"
      : null;
  }
  if (c !== 47) return null;
  const m = /(?:^|[^\w.-])([A-Za-z][\w.-]*)\/$/.exec(text.slice(Math.max(0, start - 48), start));
  if (!m) return null;
  return /^(?:azure|azure_ai|azure_openai|azure-openai|deployments|engines)$/i.test(m[1]!) ? "azure" : "openai";
}

const TS_EXT = new Set(["ts", "tsx", "mts", "cts"]);

/**
 * Text that reads as a TypeScript module: an import from a quoted module, or an exported interface, type, function,
 * const or class at the start of a line, within the first 4,000 characters, and a typed declaration somewhere.
 */
function looksLikeTsModule(text: string): boolean {
  const head = text.slice(0, 4000);
  const mod = /^[ \t]*import\s[^\n;]*\bfrom\s*["'][^"'\n]+["']|^[ \t]*export\s+(?:default\s+|declare\s+)?(?:interface|type|function|const|let|class|async\s+function|enum)\s/m.test(head);
  return mod && /:\s*(?:string|number|boolean|unknown|any|void|Promise<|readonly\s)|\binterface\s+\w+|\btype\s+\w+\s*=/.test(text.slice(0, 20000));
}

/** TypeScript, or JavaScript with an @flow pragma in its leading comments: string-literal unions there are types. */
function typedJs(ext: string, text: string): boolean {
  if (TS_EXT.has(ext)) return true;
  const lead = /^(?:#![^\n]*)?(?:\s|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*/.exec(text.slice(0, 4000));
  return !!lead && /@flow\b/.test(lead[0]);
}

/** A model key right before the value on its line ("MODEL = ", "model: ", "\"model\": "): a cheap check for bulk files. */
function settingBefore(text: string, start: number): boolean {
  const prefix = text.slice(Math.max(lineStartOf(text, start), start - 200), start);
  return /model\w*["']?\s*(?:=>|:=|:|=|\()\s*["'`]?$/i.test(prefix);
}

/** A file that names old models this many times is treated as data: findings are kept, lines are not planned one by one. */
export const BULK_MATCHES = 500;

// ---------------------------------------------------------------- per-file analysis

type FileKind = "py" | "js" | "json" | "yaml" | "toml" | "ini" | "env" | "docs" | "generic";

const JS_EXT = new Set(["js", "jsx", "mjs", "cjs", "ts", "tsx", "mts", "cts"]);
const JSON_EXT = new Set(["json", "jsonc", "json5", "jsonl"]);
/** Folders that hold test data or saved output: report, never edit. */
const TEST_DATA_DIR = /(?:^|\/)(?:fixtures|__fixtures__|testdata|test-data|test_data|mocks|__mocks__|cassettes|snapshots|__snapshots__|recordings|results|benchmarks?)\//;

function fileKind(path: string, ctx: FileContext): FileKind {
  if (ctx === "docs") return "docs";
  if (ctx === "env") return "env";
  const ext = extension(path);
  if (ext === "py" || ext === "pyi") return "py";
  if (JS_EXT.has(ext)) return "js";
  if (JSON_EXT.has(ext)) return "json";
  // A .prompt file (dotprompt, Continue): YAML front matter, then text. See promptTextAt.
  if (ext === "yaml" || ext === "yml" || ext === "prompt") return "yaml";
  if (ext === "toml") return "toml";
  if (ext === "ini" || ext === "cfg") return "ini";
  return "generic";
}

/** Where the text of a .prompt file starts: after its YAML front matter (---, keys, ---), or 0 when it has none. */
function promptTextAt(text: string): number {
  return /^\ufeff?---[ \t]*\r?\n[\s\S]*?\n---[ \t]*(?:\r?\n|$)/.exec(text)?.[0].length ?? 0;
}

interface Site {
  /** offsets in the analysed text (decoded cell text for notebooks) */
  m: ModelMatch;
  text: string;
  /** returns null when the match is not reported (inside a comment) */
  inspect: () => Inspected | null;
}

interface Inspected {
  plan: (p: PlanCtx) => Plan;
  /** the match sits in a clear model setting (needed for generic IDs like "tts") */
  strong: boolean;
  mode: Mode;
  /** the mode comes from the line itself (a prefix, the client, the block around it), not from the whole file */
  proven?: boolean;
  /** the only Azure sign is another entry next to the value: not proof for another maker's model */
  weakAzure?: boolean;
  /** the line sets a model for a local model server (Ollama, LM Studio, llama.cpp), which runs it on the machine */
  local?: boolean;
  /** something shows the name is used (see evidence.ts). Left out where the kind of line is proof by itself. */
  proof?: () => boolean;
}

/**
 * What shows that a name in Python or JS is used: an SDK or framework call holds it, the file calls a provider, the
 * call around it is a model call (Agent("...")), or its setting is read by name in a file that calls a provider.
 */
function provenRole(c: CodeFile, role: Role, pos: number, path: string, project: Project | undefined, usesHere: () => boolean): boolean {
  if (role.t === "sdk" || role.t === "var" || role.t === "special" || (role.t === "call" && role.call.kind !== "unknown")) return true;
  if (usesHere()) return true;
  if (role.t === "call" && modelCallee(role.call.label)) return true;
  const str = c.L.stringAt(pos);
  const b = str && c.L.enclosing(str.start);
  // def send(messages, model="gpt-4o"): a function's own parameters are no request, whatever they are called.
  let def = false;
  if (b && b.ch === "(") {
    const callee = c.callee(b.open);
    def = /\b(?:def|function|class)\s+$/.test(c.text.slice(Math.max(0, callee.start - 12), callee.start));
    if (!def && modelCallee(callee.text)) return true;
  }
  // { model: "gpt-4o", messages }, dict(model="gpt-4o", max_tokens=100): the body of a request, wherever it is sent.
  if (b && !def && (b.ch === "{" || b.ch === "(") && requestShape(c.text.slice(b.open + 1, Math.min(b.close, b.open + 3000)))) return true;
  if (!str) return false;
  // "aider --model gpt-4o --yes", '{"model": "gpt-4o", "messages": [...]}': a command line or a request body in a string.
  if (usedInString(c.text.slice(str.cs, pos), c.text.slice(str.cs, Math.min(str.ce, str.cs + 5000)))) return true;
  const before = c.text.slice(Math.max(lineStartOf(c.text, str.start), str.start - 200), str.start);
  if (/^promptfooconfig\b/.test(basename(path)) || envDefault(before) || envSet(before)) return true;
  const holder = b && b.ch === "{" ? settingName(c.text, b.open) : undefined;
  const own = settingName(c.text, str.start);
  if ((own && defaultModelName(own)) || (holder && defaultModelName(holder))) return true;
  if (!project) return false;
  const name = own ?? (role.t === "modelish" ? role.name?.replace(/^.*\./, "") : undefined);
  return !!name && distinctName(name) && project.readWithProvider(name, path);
}

/** The name or key a value on its line is given to, or the environment variable it is the default of. */
function settingName(text: string, start: number): string | undefined {
  const pre = text.slice(Math.max(lineStartOf(text, start), start - 200), start);
  return /([A-Za-z_$][\w$]*)["']?\s*(?::[^=,"'`(){}]*)?[:=]\s*(?:[\w.]+\(\s*(?:default\s*=\s*)?)?$/.exec(pre)?.[1];
}

/** The code of a Vue, Svelte or Astro file: its <script> blocks, and Astro's front matter. */
function componentScripts(ext: string, text: string): Array<[number, number]> {
  if (ext !== "vue" && ext !== "svelte" && ext !== "astro") return [];
  const out: Array<[number, number]> = [];
  const front = ext === "astro" ? /^\s*---[ \t]*\r?\n([\s\S]*?)\n---/.exec(text) : null;
  if (front) out.push([front[0].indexOf(front[1]!), front[0].length - 3]);
  for (const m of text.matchAll(/(<script\b[^>]*>)([\s\S]*?)<\/script>/gi)) out.push([m.index + m[1]!.length, m.index + m[1]!.length + m[2]!.length]);
  return out;
}

/** The text with everything outside the regions blanked, so offsets stay the same. */
function onlyRegions(text: string, regions: ReadonlyArray<[number, number]>): string {
  let out = "";
  let at = 0;
  for (const [a, b] of regions) {
    out += text.slice(at, a).replace(/[^\r\n]/g, " ") + text.slice(a, b);
    at = b;
  }
  return out + text.slice(at).replace(/[^\r\n]/g, " ");
}

/** Languages other than Python and JS whose files call models from code. */
const OTHER_CODE_EXT = new Set(["go", "java", "kt", "kts", "scala", "cs", "rb", "php", "rs", "swift", "c", "cc", "cpp", "cxx", "h", "hpp", "m", "mm", "dart", "ex", "exs", "lua"]);
/** Workflow exports (n8n, Flowise, Langflow, Dify): the JSON is the program. */
const JSON_WORKFLOW = /"n8n-nodes-|@n8n\/|"edges"\s*:\s*\[/;

/** Maps analysed-text offsets to raw file offsets, and encodes inserted text (identity except for notebooks). */
interface Coords {
  start: (pos: number) => number;
  end: (pos: number) => number;
  encode: (s: string) => string;
}

const IDENTITY: Coords = { start: (x) => x, end: (x) => x, encode: (s) => s };

interface Env {
  path: string;
  ctx: FileContext;
  li: LineIndex;
  opts: AnalyzeOptions;
  idx: ModelIndex;
  hints: () => Hints;
  syntax: Syntax;
  /** long lines are skipped (minified file) rather than reported unfixable */
  minified: () => boolean;
  /** never edit (tests, fixtures, saved results) */
  noEdit: boolean;
  /** every finding in the file keeps working on the date (a recording, a migration that ran, data, translations) */
  dataKind?: DataKind;
  /** the raw offset sits in test code: a test file, or a test module of a Rust file */
  testAt?: (pos: number) => boolean;
  /** the test code at a raw offset calls the live API */
  live?: (pos: number) => boolean;
  /** raw offset of the first model mention, where the one step for a live test file sits */
  firstPos?: number;
  /** every OpenAI client in the file talks to a custom endpoint: its description */
  customEndpoint?: () => string | undefined;
  /** the file calls both OpenAI and Azure OpenAI */
  bothClients?: boolean;
  /** the call around an analysed offset passes mock_response: it never reaches a provider */
  mocked?: (pos: number) => boolean;
  /** in a migration that has run: the analysed offset is a column default no later migration changes */
  liveDefault?: (pos: number) => boolean;
  /** another vendor's host set as the base URL next to the model */
  siblingHost?: (pos: number) => string | undefined;
  /** a platform the line itself names: a VERTEX_* name on the line, vertex_project in the YAML record around it */
  linePlatform?: (pos: number) => string | undefined;
}

let goConst: RegExp | undefined;
let javaConst: RegExp | undefined;

/** SDK constants (openai.GPT4oMini, openai.ChatModelGPT4o, ChatModel.GPT_4O) in Go and Java/Kotlin. */
function findSdkConstants(text: string, ext: string, idx: ModelIndex): ModelMatch[] {
  const go = ext === "go";
  const jv = ext === "java" || ext === "kt" || ext === "kts" || ext === "scala";
  if (!go && !jv) return [];
  const table = go ? GO_MODEL_CONSTANTS : JAVA_MODEL_CONSTANTS;
  let re: RegExp;
  if (go) {
    goConst ??= new RegExp(
      `(?<![\\w$])[A-Za-z_]\\w*\\.(${Object.keys(GO_MODEL_CONSTANTS)
        .sort((a, b) => b.length - a.length)
        .join("|")})(?![\\w$])`,
      "g",
    );
    re = goConst;
  } else {
    javaConst ??= new RegExp(
      `(?<![\\w$])(${Object.keys(JAVA_MODEL_CONSTANTS)
        .sort((a, b) => b.length - a.length)
        .map(escapeRe)
        .join("|")})(?![\\w$])`,
      "g",
    );
    re = javaConst;
  }
  const out: ModelMatch[] = [];
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const model = table[m[1]!];
    if (model && idx.byModel.has(model)) out.push({ start: m.index, end: m.index + m[0].length, model });
  }
  return out;
}

/** A Python module that imports pytest: a test helper or fixture module, whatever its name. */
const IMPORTS_PYTEST = /^[ \t]*(?:import[ \t]+pytest\b|from[ \t]+pytest\b)/m;

export function analyzeFile(file: VirtualFile, path: string, idx: ModelIndex, opts: AnalyzeOptions): FileAnalysis | null {
  let ctx = classifyPath(path);
  if (ctx === "notebook") return analyzeNotebook(file, path, idx, opts);
  const raw = file.content;
  // Classic Mac files end lines with a lone CR. Analyse them with LF (same offsets), write edits back with CR.
  const crOnly = raw.includes("\r") && !raw.includes("\n");
  const text = crOnly ? raw.replace(/\r/g, "\n") : raw;
  const ext = extension(path);
  if (ctx === "code" && (ext === "py" || ext === "pyi") && IMPORTS_PYTEST.test(text)) ctx = "test";
  if (ctx === "code" && JS_EXT.has(ext) && jsTestFile(path, text)) ctx = "test";
  const consts = opts.detectOnly ? [] : findSdkConstants(text, ext, idx);
  const constStarts = new Set(consts.map((c) => c.start));
  const matches = opts.detectOnly ? [] : [...idx.findModels(text), ...consts].sort((a, b) => a.start - b.start);
  const endpoints = [
    ...(idx.endpointEvents.length && !opts.detectOnly ? idx.findEndpoints(text) : []),
    ...(idx.detects.length ? idx.findDetects(path, text) : []),
  ];
  if (matches.length === 0 && endpoints.length === 0) return null;
  // A file with an extension Breakdate does not know, written as a TypeScript module (.vibe and other TS dialects):
  // read it with the TypeScript rules.
  const tsDialect = fileKind(path, ctx) === "generic" && !lexSpecFor(path) && looksLikeTsModule(text);
  const kind: FileKind = tsDialect ? "js" : fileKind(path, ctx);
  const scripts = kind === "generic" ? componentScripts(ext, text) : [];
  // Many mentions: a table, a list or saved output. Keep each finding but skip the per-line call analysis, which
  // costs time for every match (one manual step covers the file).
  const bulk = matches.length > BULK_MATCHES ? bulkStep(matches) : undefined;
  let hints: Hints | undefined;
  let minified: boolean | undefined;
  let cf: CodeFile | undefined;
  let lx: Lexed | null | undefined;
  const code = (): CodeFile => {
    if (!cf) {
      cf = scripts.length
        ? new CodeFile(onlyRegions(text, scripts), "js", false, true)
        : new CodeFile(text, kind === "py" ? "python" : "js", kind === "json", kind === "js" && (tsDialect || typedJs(ext, text)));
      cf.knownModel = knownModelIn(idx);
      if (kind === "js" && opts.project) cf.aiSdkResponses = opts.project.aiSdkResponses(path);
    }
    return cf;
  };
  const generic = (): Lexed | undefined => {
    if (lx === undefined) {
      const spec = lexSpecFor(path);
      lx = spec ? lex(text, spec.mode, spec.flags) : null;
    }
    return lx ?? undefined;
  };
  const fileMode = fileModeFor(kind, text, code, generic);
  let uses: boolean | undefined;
  /** the file's code calls a model provider */
  const usesHere = (): boolean =>
    (uses ??= usesProvider(hintText(kind, text, code, generic), kind === "py" ? "python" : kind === "js" || scripts.length ? "js" : "other"));
  const importedBy = opts.project ? (name: string) => opts.project!.importerOf(file.path, name) : undefined;
  const batch = ext === "jsonl" && looksLikeBatchInput(text);
  const packageJson = basename(path) === "package.json";
  // Strings (or, with no lexer, lines) that hold a recorded API response, checked once each.
  const responseText = new Map<number, boolean>();
  const recorded = (from: number, to: number): boolean => {
    let v = responseText.get(from);
    if (v === undefined) responseText.set(from, (v = RESPONSE_TEXT.test(text.slice(from, to))));
    return v;
  };
  // A line comment in a file Breakdate cannot lex (.defaults, .conf-like files): "#" at the start of the line.
  const hashLine = (pos: number): boolean => kind === "generic" && !generic() && /^[ \t]*#/.test(text.slice(lineStartOf(text, pos), pos + 1));
  // An OpenAPI or Swagger document: an openapi or swagger root key, paths with components or definitions (a fragment
  // merged into a spec), or a file named for it.
  const openapi =
    (kind === "yaml" || kind === "json") &&
    (/(?:swagger|openapi)[^/]*$/i.test(basename(path)) ||
      (kind === "yaml"
        ? /^(?:openapi|swagger)[ \t]*:/m.test(text) || (/^(?:types|service)[ \t]*:/m.test(text) && /^[ \t]+docs[ \t]*:/m.test(text)) || (/^paths[ \t]*:/m.test(text) && /^(?:components|definitions)[ \t]*:/m.test(text))
        : /"(?:openapi|swagger)"\s*:/.test(text.slice(0, 4000))));
  // @ts-ignore only silences a type error: the line still runs. @ts-expect-error marks a line written to fail type checks.
  const typeChecks = kind === "js" && /@ts-expect-error\b|[tT]ypeTests?\b/.test(text);
  const promptText = ext === "prompt" ? promptTextAt(text) : undefined;
  const inspectAt = (m: ModelMatch): Inspected | null => {
    if (promptText !== undefined && m.start >= promptText) return { plan: (p) => specialPlan(p, "prose"), strong: false, mode: "openai" };
    const prefix = prefixMode(text, m.start);
    const azurePrefix = prefix === "azure";
    // AZURE_OPENAI_DEPLOYMENT_NAME: 'gpt-4o' in Bicep, a script or a Dockerfile names an Azure deployment.
    const azureVar = kind === "generic" && !prefix && AZURE_DEPLOY_VAR.test(text.slice(lineStartOf(text, m.start), m.start));
    const base: Mode = azureVar ? "azure" : (prefix ?? fileMode);
    // SDK constants in Go and Java/Kotlin
    if (constStarts.has(m.start)) {
      const l = generic();
      if (l?.inComment(m.start) || l?.stringAt(m.start)) return null;
      return { plan: (p) => (bulk ? bulk(p) : (preamble(p) ?? constPlan(p, text.slice(m.start, m.end)))), strong: true, mode: base, proven: !!prefix };
    }
    if (bulk) {
      // Only the cheap checks: comments, docstrings and code outside strings are still left out.
      if (kind === "py" || kind === "js" || kind === "json") {
        const c = code();
        if (c.L.inComment(m.start)) return null;
        const s = c.L.stringAt(m.start);
        if (!s || s.q === "/" || c.isDocString(s)) return null;
        if (c.typeListAt(s)) return { plan: (p) => specialPlan(p, "type-list"), strong: false, mode: base };
        if (objectKey(c, s)) return { plan: (p) => specialPlan(p, "catalog"), strong: false, mode: base };
        // JSON: an item of a list of plain strings held by an object key ("models": ["gpt-4o-mini", ...]), as the
        // per-line catalog check reads it. A list under a model setting key stays as it is.
        if (kind === "json" && jsonNameListItem(c, s)) return { plan: (p) => specialPlan(p, "catalog"), strong: false, mode: base };
      } else if (kind === "yaml" || kind === "toml" || kind === "ini" || kind === "env") {
        if (configComment(kind, text, m.start)) return null;
        // The catalog and table checks the per-line path makes: a speed guard must never change a line's severity.
        const rec = kind === "yaml" ? yamlRecordAt(text, m.start) : undefined;
        if (rec) return { plan: (p) => specialPlan(p, rec), strong: false, mode: base };
        if (kind === "yaml" && !prefix) {
          const blk = yamlBlockAt(text, m.start);
          if (blk) return { plan: bulk, strong: settingBefore(text, m.start), mode: blk, proven: true };
        }
      } else if (kind !== "docs" && (generic()?.inComment(m.start) || hashLine(m.start))) return null;
      return { plan: bulk, strong: settingBefore(text, m.start), mode: base, proven: !!prefix };
    }
    const inScript = scripts.some(([a, b]) => m.start >= a && m.end <= b);
    switch (inScript ? "js" : kind) {
      case "docs":
        return { plan: () => ({ fixable: false, edits: [], manual: [], risks: [] }), strong: false, mode: fileMode };
      case "py":
      case "js":
      case "json": {
        const c = code();
        if (kind === "json") {
          const emb = embeddedYaml(c, text, m, prefix);
          if (emb !== undefined) return emb;
        }
        // A fine-tune ID is read from its "ft:" start: "Use ft:gpt-4o:acme::id here" is a sentence.
        const role = c.role(m.fineTune?.start ?? m.start);
        // Model IDs in Python, JS and JSON live in strings. Outside strings it is an identifier or syntax.
        if (role.t === "comment" || role.t === "bare") return null;
        // package.json scripts: names and commands, reported only with a model flag in the command.
        if (packageJson && kind === "json" && inScripts(c, m.start)) return null;
        const lm = prefix ?? lineMode(c, role, text, m);
        // A call under // @ts-expect-error, or in a typeTests function nothing calls, is only compiled.
        if (typeChecks && typeCheckAt(c, m.start)) return { plan: (p) => specialPlan(p, "type-check"), strong: false, mode: lm === "azure?" ? "azure" : (lm ?? fileMode) };
        const out: Inspected = {
          plan: (p) => {
            const pl = planCode(c, role, inScript ? { ...p, syntax: "js" } : p, { json: kind === "json", inline: false, importedBy, batch });
            // A component's script is read, never edited.
            return inScript && pl.fixable ? checkUsePlan(p) : pl;
          },
          proof:
            kind === "json"
              ? () => batch || packageJson || role.t === "special" || jsonSettingsFile(basename(path), matches.length) || JSON_WORKFLOW.test(text)
              : () => provenRole(c, role, m.start, path, opts.project, usesHere),
          strong: isStrongRole(role),
          mode: lm === "azure?" ? "azure" : (lm ?? fileMode),
          proven: lm !== null,
          weakAzure: lm === "azure?",
        };
        if (kind !== "json" && localRuntimeAt(c, text, m.start)) out.local = true;
        return out;
      }
      case "yaml":
      case "toml":
      case "ini":
      case "env": {
        // OpenAPI and Swagger documents: examples, code samples and descriptions are docs.
        if (openapi && !configComment("yaml", text, m.start) && yamlDocKeyAt(text, m.start)) {
          return { plan: (p) => specialPlan(p, "example"), strong: false, mode: base };
        }
        const cc: ConfigCtx =
          kind === "yaml" ? yamlCtx(text, m.start) : kind === "env" ? envCtx(text, m.start) : iniCtx(text, m.start, kind === "ini");
        if (cc.comment) return null;
        if (cc.isKey) {
          const why = cc.tableKey ? "table" : "catalog";
          return { plan: (p) => specialPlan(p, why), strong: false, mode: base };
        }
        // Text for people: a description, an error message, a keyword list, a sentence in a block scalar.
        if (cc.text) {
          const why = cc.text;
          return { plan: (p) => specialPlan(p, why), strong: false, mode: base };
        }
        cc.composed = composedAround(text, m.start, m.end);
        let mode: Mode = kind === "env" ? fileMode : "openai";
        let proven = kind !== "env" || fileMode === "openai";
        if (azurePrefix || cc.azureKey) [mode, proven] = ["azure", true];
        else if (prefix === "openai" || cc.openaiKey) [mode, proven] = ["openai", true];
        else if (cc.block) [mode, proven] = [cc.block, true];
        const record = cc.record;
        return {
          plan: (p) => (record ? specialPlan(p, record) : planConfig(cc, p)),
          strong: !record && (cc.modelish || cc.azureKey),
          mode,
          proven,
        };
      }
      default: {
        const l = generic();
        if (l?.inComment(m.start) || hashLine(m.start)) return null;
        // "gpt-5\.2" with a regex escape right after the ID: a pattern, and not this model.
        if (text.charCodeAt(m.end) === 92) return { plan: (p) => specialPlan(p, "name-check"), strong: false, mode: base };
        const str = l?.stringAt(m.start);
        // A recorded response (a Jest snapshot line, a mocked body) names the model that answered, not a request.
        if (str ? str.q !== "/" && recorded(str.cs, str.ce) : recorded(lineStartOf(text, m.start), lineEndOf(text, m.start))) {
          return { plan: (p) => specialPlan(p, "response"), strong: false, mode: base };
        }
        if (str && str.q !== "/" && l) {
          const content = text.slice(str.cs, str.ce);
          const at = (m.fineTune?.start ?? m.start) - str.cs;
          // "e.g. gpt-4o" is an example; placeholder, title and alt attributes are display text; an <option> in a
          // <select> or <datalist> is an option list; t('...', { model: 'gpt-4o' }) fills in translated text.
          if (EXAMPLE_TEXT.test(content) || displayText(content, at) || i18nValueAt(l, text, str.start)) return { plan: (p) => specialPlan(p, "label"), strong: false, mode: base };
          const mk = markupRole(l, text, str.start);
          if (mk) return { plan: (p) => specialPlan(p, mk), strong: false, mode: base };
          // Description: "...", Usage: "...", Help: "...": text shown to people.
          if (GENERIC_LABEL_KEY.test(text.slice(Math.max(lineStartOf(text, str.start), str.start - 200), str.start))) {
            return { plan: (p) => specialPlan(p, "label"), strong: false, mode: base };
          }
          // {'gpt-4o': 'OpenAI GPT-4o', ...}: a key of a map is looked up, never sent.
          if (content.length === m.end - m.start && genericMapKey(text, l, str)) return { plan: (p) => specialPlan(p, "table"), strong: false, mode: base };
          // fmt.Errorf("...--model gpt-4o..."), panic!("..."), throw new X("..."): a message, flags and all.
          if (genericMessageCall(text, str) && isProseAround(content, at, true)) return { plan: (p) => specialPlan(p, "prose"), strong: false, mode: base };
          // model == "gpt-4o", strings.HasPrefix(m, "gpt-4o"), starts_with, case "gpt-4o":, a match arm pattern.
          if (genericNameCheck(text, l, str, ext)) return { plan: (p) => specialPlan(p, "name-check"), strong: false, mode: base };
          // A regex or a glob written as one word ("^(?:o\d|gpt-5(?!.*-chat))", "gpt-5*"): it recognises names.
          if (genericPattern(content, at, m.end - m.start)) return { plan: (p) => specialPlan(p, "name-check"), strong: false, mode: base };
          // ["gpt-4o-mini", "gpt-6-luna"] returned or assigned as a whole: a preset list of names, not one setting.
          if (genericNameList(text, l, str, knownModelIn(idx))) return { plan: (p) => specialPlan(p, "catalog"), strong: false, mode: base };
          // A match whose arms return display text ("5.2 credits", "Fast", "gpt-5.2-codex medium"): a label table.
          if (displayArm(text, l, str, ext, knownModelIn(idx))) return { plan: (p) => specialPlan(p, "label"), strong: false, mode: base };
        }
        // name = "gpt-5.4" above model { name = "gpt-5.4" }: the deployment's own label. The model line below retires.
        if (str && (ext === "tf" || ext === "bicep") && deploymentLabel(text, str.start, str.ce, text.slice(m.start, m.end))) {
          return { plan: (p) => specialPlan(p, "deployed"), strong: false, mode: "azure" };
        }
        const modelish = !!str && genericModelish(text, str.start);
        // Page text in HTML, and sentences inside strings, are text, not settings.
        const prose = !modelish && (str ? str.q !== "/" && isProseAround(text.slice(str.cs, str.ce), m.start - str.cs) : l?.mode === "markup");
        if (prose) return { plan: (p) => specialPlan(p, "prose"), strong: false, mode: base };
        const composed = !!str && (str.ce - str.cs !== m.end - m.start || text.slice(str.cs, str.ce) !== text.slice(m.start, m.end));
        return {
          plan: (p) => planGeneric(modelish, genericRisky(text), p, composed),
          proof: OTHER_CODE_EXT.has(ext) || scripts.length ? usesHere : undefined,
          strong: modelish,
          mode: base,
          proven: !!prefix || azureVar,
        };
      }
    }
  };
  const sites: Site[] = matches.map((m) => ({ m, text, inspect: () => inspectAt(m) }));
  const out: FileAnalysis = { findings: [], intents: [] };
  const li = new LineIndex(text);
  const dataish = kind === "json" || kind === "yaml" || kind === "toml" || kind === "ini" || (kind === "generic" && !lexSpecFor(path));
  const dataKind =
    ctx === "docs"
      ? undefined
      : fileDataKind({
          path,
          text,
          dataish,
          structured: kind === "json" || kind === "yaml",
          code: ctx === "code" && (kind === "py" || kind === "js" || (kind === "generic" && !!lexSpecFor(path))),
          newestSibling: () => opts.project?.newestSibling(path) ?? true,
        });
  // Rust keeps unit tests in the source file: those parts are test code.
  const rustTests = ext === "rs" && ctx !== "test" && /#\[/.test(text) ? rustTestRegions(text, generic()!) : [];
  // Whether test code at an offset calls the live API: Python per test function, other files per file. Comments and
  // docstrings are left out: a key read named in a docstring is not a call.
  const liveAt =
    ctx === "test" || rustTests.length ? liveJudge(path, codeOnly(kind, text, code, generic), kind === "py") : liveJudge(path, text, kind === "py");
  let customEndpoint: [string | undefined] | undefined;
  const env: Env = {
    path: file.path,
    ctx,
    li,
    opts,
    idx,
    // Comments and docstrings say nothing about where a call goes: a commented-out Vertex block is not a sign.
    hints: () => {
      if (!hints) {
        hints = fileHints(hintText(kind, text, code, generic));
        if (VERTEX_PATH.test(normalizePath(path)) && !hints.providers.has("google-vertex")) hints.providers.add("google-vertex");
      }
      return hints;
    },
    linePlatform: (pos) => {
      if (/\bVERTEX|\bvertex_?(?:ai_?)?model/i.test(text.slice(lineStartOf(text, pos), pos))) return "google-vertex";
      if (kind === "yaml" && /\bvertex_(?:project|location|credentials)[ \t]*:/.test(yamlRecordText(text, pos))) return "google-vertex";
      return undefined;
    },
    syntax: kind === "py" ? "python" : kind === "js" || kind === "json" ? "js" : "config",
    minified: () => (minified ??= looksMinified(path, text)),
    noEdit: ctx === "test" || TEST_DATA_DIR.test(path) || dataKind !== undefined,
    dataKind,
    testAt: ctx === "test" ? () => true : rustTests.length ? (pos) => inRegions(rustTests, pos) : undefined,
    live: kind === "js" && ctx === "test" ? (pos) => liveAt(pos) && !skippedJsTestAt(code(), pos) : liveAt,
    firstPos: matches[0]?.start,
    customEndpoint: kind === "py" || kind === "js" ? () => (customEndpoint ??= [customEndpointOf(text, code())])[0] : undefined,
    siblingHost: kind === "py" || kind === "js" ? (pos) => siblingHost(code(), text, pos) : undefined,
    bothClients: fileMode === "unclear",
    mocked: /\bmock_response\b/.test(text) ? (pos) => (kind === "py" || kind === "js" ? code().mockedCallAt(pos) : rawMockedCall(text, pos)) : undefined,
    liveDefault: dataKind === "history" && opts.project ? (pos) => opts.project!.liveSqlDefault(path, text, pos) : undefined,
  };
  const coords: Coords = crOnly ? { ...IDENTITY, encode: (s) => s.replace(/\r?\n/g, "\r") } : IDENTITY;
  const tracked = emitSites(out, sites, env, coords);
  if (batch) batchAsOneUnit(tracked, file.path);
  // endpoints
  const commentAt = (pos: number): boolean => {
    if (promptText !== undefined && pos >= promptText) return true;
    switch (kind) {
      case "py":
      case "js":
      case "json":
        return code().L.inComment(pos);
      case "yaml":
        return yamlCtx(text, pos).comment;
      case "env":
        return envCtx(text, pos).comment;
      case "toml":
      case "ini":
        return iniCtx(text, pos, kind === "ini").comment;
      case "docs":
        return false;
      default:
        return (generic()?.inComment(pos) ?? false) || hashLine(pos);
    }
  };
  emitEndpoints(out, endpoints, {
    file: file.path,
    path,
    ctx,
    text,
    opts,
    syntax: env.syntax,
    place: (pos) => ({ line: li.line(pos), column: li.column(pos) }),
    skip: (ep) => {
      if (li.lineLength(ep.start) > MAX_LINE_CHARS && env.minified()) return true;
      if (commentAt(ep.start)) return true;
      // description: 'Also build Linux arm64 (ubuntu-22.04-arm)' is text for people.
      if (kind === "yaml" && !ep.chain && yamlCtx(text, ep.start).text === "prose") return true;
      // ReturnType<typeof client.beta.threads.runs.stream> is a type. Runtime.NODEJS_20_X.bundlingImage is a build image.
      if (ep.chain && /\btypeof\s+[\w$.]*$/.test(text.slice(Math.max(0, ep.start - 60), ep.start))) return true;
      if (text.startsWith(".bundlingImage", ep.end)) return true;
      return (kind === "py" || kind === "js") && namedInText(code(), text, ep.start, ep.chain);
    },
    routeList: kind === "py" || kind === "js" ? (pos) => code().routeList(pos) : undefined,
    fileMode,
    testAt: env.testAt,
    live: env.live,
    dataKind,
    inspectAt,
    noSteps: kind === "docs",
  });
  return out;
}

/** The position is code inside a string: `${...}` in a template literal, {...} in a Python f-string. */
function inSubstitution(c: CodeFile, st: StrTok, pos: number): boolean {
  const t = c.text;
  const template = st.q === "`";
  if (!template && !(c.lang === "python" && /(?<!\w)(?:f|rf|fr)["']+$/i.test(t.slice(Math.max(0, st.cs - 6), st.cs)))) return false;
  let depth = 0;
  for (let k = st.cs; k < pos; k++) {
    const ch = t.charCodeAt(k);
    if (ch === 125) depth = Math.max(0, depth - 1);
    else if (ch !== 123) continue;
    else if (depth || (template && t.charCodeAt(k - 1) === 36)) depth++;
    // "{{" in an f-string is a plain brace
    else if (!template && t.charCodeAt(k + 1) === 123) k++;
    else if (!template) depth++;
  }
  return depth > 0;
}

/**
 * An SDK chain written inside a string is prose ("we call client.audio.translations.create"), not a call. A path, a
 * host or a detect rule match in a docstring, or inside a sentence in a string (a warning, an error message), is text.
 */
function namedInText(c: CodeFile, text: string, pos: number, chain: boolean): boolean {
  const st = c.L.stringAt(pos);
  if (!st) return false;
  if (chain) return !inSubstitution(c, st, pos);
  if (st.q !== "/" && c.labelValue(st)) return true;
  return st.q !== "/" && ((c.lang === "python" && c.isDocString(st)) || isProseAround(text.slice(st.cs, st.ce), pos - st.cs, true));
}

/** What emitEndpoints needs to know about the text the matches were found in. Offsets are offsets in `text`. */
interface EndpointEnv {
  /** path as given, for the findings */
  file: string;
  /** normalised path */
  path: string;
  ctx: FileContext;
  text: string;
  opts: AnalyzeOptions;
  syntax: Syntax;
  /** 1-based line and column in the file */
  place: (pos: number) => { line: number; column: number };
  /** a comment, or text inside a string: nothing here runs */
  skip: (ep: EndpointMatch) => boolean;
  /** Python and JS only: the path sits in a list of API routes */
  routeList?: (pos: number) => boolean;
  fileMode: Mode;
  testAt?: (pos: number) => boolean;
  live?: (pos: number) => boolean;
  dataKind?: DataKind;
  /** how a model named by a price change is used */
  inspectAt: (m: ModelMatch) => Inspected | null;
  /** docs: findings only, no manual steps */
  noSteps: boolean;
}

/** Findings and manual steps for endpoint paths, hosts and detect rules. */
function emitEndpoints(out: FileAnalysis, endpoints: readonly EndpointMatch[], env: EndpointEnv): void {
  const { text, opts, dataKind } = env;
  const seenEndpoint = new Set<string>();
  for (const ep of endpoints) {
    if (!ep.presence && env.skip(ep)) continue;
    const e = ep.event;
    const daysLeft = daysBetween(opts.today, e.date);
    if (!inWindow(daysLeft, opts.withinDays)) continue;
    const { line, column } = env.place(ep.start);
    // A host and a path of one event can both match at one spot: report it once.
    const spot = `${line}:${column}:${e.id}`;
    if (seenEndpoint.has(spot)) continue;
    seenEndpoint.add(spot);
    const pathEndpoint = e.kind === "endpoint-retirement" && ep.endpoint.startsWith("/");
    // A list of API routes names paths and requests nothing. In a file that only talks to Azure, an OpenAI path
    // retirement does not apply.
    let routeNote: string | undefined;
    if (pathEndpoint && !ep.presence && env.routeList?.(ep.start)) routeNote = routeListMessage(text.slice(ep.start, ep.end), e);
    else if (pathEndpoint && !ep.presence && e.provider === "openai" && env.fileMode === "azure") routeNote = azureEndpointMessage(text.slice(ep.start, ep.end), e);
    // client.audio.translations.create on a Groq or Together client, in a file with no OpenAI client: not OpenAI's API.
    else if (pathEndpoint && !ep.presence && ep.chain && e.provider === "openai" && env.routeList) {
      const other = otherSdkOnly(text);
      if (other) routeNote = otherSdkEndpointMessage(text.slice(ep.start, ep.end), e, other);
    }
    const inTest = !ep.presence && !!env.testAt?.(ep.start);
    // Recordings, data and tests that do not call the live service keep working on the date.
    const quiet = !!dataKind || (inTest && !env.live?.(ep.start));
    // A price change or a free-tier cut that names a model: the line is read like a model line. It counts only where
    // a call (or a default) uses the model; a type, a table, a list or text is a note.
    const matchText = ep.presence ? ep.endpoint : text.slice(ep.start, ep.end);
    let price: { setting: boolean; where?: string } | undefined;
    if (!ep.presence && (e.kind === "price-change" || e.kind === "free-tier-cut") && looksLikeModelName(matchText)) {
      const insp = env.inspectAt({ start: ep.start, end: ep.end, model: matchText });
      if (!insp) continue;
      const pc: PlanCtx = {
        start: ep.start,
        end: ep.end,
        matchText,
        model: matchText,
        event: e,
        target: targetFor(e, opts.override),
        azure: insp.mode !== "openai",
        azureSure: insp.mode === "azure",
        today: opts.today,
        swapOnly: !!opts.swapModelOnly,
        syntax: env.syntax,
      };
      const pl = insp.plan(pc);
      price = { setting: pl.severity !== "info" && insp.strong };
      if (pl.why) price.where = SPECIAL_WHERE[pl.why];
    }
    let message = routeNote
      ? routeNote
      : price
        ? price.setting
          ? priceMessage(matchText, e, daysLeft)
          : priceInfoMessage(matchText, e, daysLeft, price.where ?? "named")
        : pathEndpoint
          ? endpointMessage(ep.endpoint, e, daysLeft)
          : serviceMessage(ep.endpoint, e, daysLeft, !!ep.presence);
    if (quiet) message += ` ${dataKind ? QUIET_NOTE[dataKind] : livePath(env.path) ? TEST_TIER_NOTE_INTEGRATION : TEST_TIER_NOTE}`;
    const severity = quiet || routeNote || (price && !price.setting) ? "info" : (ep.severity ?? severityFor(e));
    const f: Finding = {
      ruleId: RULE.endpoint,
      eventId: e.id,
      file: env.file,
      line,
      column,
      match: matchText,
      date: e.date,
      daysLeft,
      severity,
      context: inTest ? "test" : env.ctx,
      message,
      fixable: false,
      confidence: e.confidence,
    };
    if (e.replacements?.[0]) f.replacement = e.replacements[0];
    if (e.sources[0]) f.docsUrl = e.sources[0].url;
    out.findings.push(f);
    if (!env.noSteps && severity !== "info") {
      out.intents.push({
        key: findingKey(f),
        file: env.file,
        edits: [],
        manual: [{ file: env.file, line, message: `${f.message} ${e.summary}`, docsUrl: f.docsUrl, ruleId: "endpoint" }],
      });
    }
  }
}

/**
 * Files Breakdate does not parse (a YAML step with inline Python): the call whose parentheses hold pos passes
 * mock_response=. Looks back and forward at most 3,000 characters.
 */
function rawMockedCall(text: string, pos: number): boolean {
  let depth = 0;
  let open = -1;
  for (let k = pos - 1; k >= Math.max(0, pos - 3000); k--) {
    const c = text.charCodeAt(k);
    if (c === 41) depth++;
    else if (c === 40) {
      if (depth === 0) {
        open = k;
        break;
      }
      depth--;
    }
  }
  if (open < 1 || !/[\w$]/.test(text[open - 1]!)) return false;
  depth = 0;
  for (let k = open; k < Math.min(text.length, open + 6000); k++) {
    const c = text.charCodeAt(k);
    if (c === 40) depth++;
    else if (c === 41 && --depth === 0) return /\bmock_response\s*=/.test(text.slice(open, k));
  }
  return false;
}

/** Sentences added to a non-model finding in a file whose findings all keep working. */
const QUIET_NOTE: Record<DataKind, string> = {
  recording: "This is a recorded HTTP exchange or trace: it is never sent again, so it keeps working.",
  history: "This is a database migration that has already run.",
  datafile: "This is a data file (results, prices or logs), so it keeps working.",
  prose: "This is text shown to people, so it keeps working.",
  image: "This is an image file (an SVG chart or drawing), so it keeps working.",
  patch: "This is a patch file: it changes other code, not this project's own files.",
  example: "This is a file of published examples (API docs, sample requests or sample payloads), so it keeps working.",
  generated: "This is a generated file (build output or a cache), so change its source, not this file.",
  lookup: "This code works out prices or counts tokens and calls no model, so it keeps working.",
};

/** Keys right before a string in other languages whose value is text shown to people. */
const GENERIC_LABEL_KEY =
  /(?:^|[\s{,(])["']?(?:[Dd]escription|DESCRIPTION|[Uu]sage|[Hh]elp(?:[Tt]ext)?|[Ss]hort|[Ll]ong|[Ss]ummary|[Ll]abel|[Hh]int|[Pp]laceholder|[Tt]ooltip|[Ee]xample)["']?\s*(?::=|:|=>|=)\s*$/;
/** Calls in other languages whose argument right here is a message: errors, panics, logs and prints. */
const GENERIC_MESSAGE_CALL =
  /(?:\b(?:Errorf|Sprintf|Printf|Println|Print|Fatalf|Fatal|Fatalln|Panicf|Panic|Warnf|Warn|Warning|Infof|Info|Debugf|Debug|Error|New|Wrap|Wrapf)|\b(?:panic|bail|anyhow|eprintln|println|print|warn|error|info|debug|ensure|assert|unreachable|todo|eyre)!|\bthrow\s+new\s+[A-Z]\w*|\braise\s+[A-Z]\w*|\.(?:about|help|long_help|description|usage)|\b[A-Z]\w*(?:Error|Exception))\s*\(\s*$/;
/** Methods and functions in other languages that compare or search a name. */
const GENERIC_NAME_CHECK =
  /^(?:starts_with|ends_with|contains|HasPrefix|HasSuffix|Contains|ContainsAny|EqualFold|TrimPrefix|TrimSuffix|CutPrefix|CutSuffix|strip_prefix|strip_suffix|trim_start_matches|trim_end_matches|eq_ignore_ascii_case|startsWith|endsWith|includes|equals|equalsIgnoreCase|contentEquals|matches|start_with\?|end_with\?|include\?|indexOf|lastIndexOf|hasPrefix|hasSuffix|MustCompile|is_match)$/;

/**
 * Regex syntax that no plain value has: an anchor, a group with an alternation or "(?", a character class with a range
 * or a quantifier, an escaped class (\d), a quantified dot. A "$" followed by a name ("gpt-4o$SUFFIX") is a variable,
 * and "[1m]" after an ID is a suffix, so neither counts.
 */
const REGEX_SYNTAX = /\^|\$(?:$|[|)])|\(\?|\([^()]*\|[^()]*\)|\[[^\]]*[-\\][^\]]*\]|\[[^\]]+\][*+?]|\\[.dwsb]|\.[*+?]/;

/**
 * A string in another language that is a pattern, not a name: one word with regex syntax ("^gpt-4o$",
 * "(?:o\d|gpt-5)"), or a glob right at the ID ("gpt-5*", "*codex*"). A URL is not a pattern, and neither is a sed
 * replacement (s|MODEL|gpt-4o|), which writes the name.
 */
function genericPattern(content: string, at: number, len: number): boolean {
  if (/^[a-z][\w+.-]*:\/\//i.test(content) || /["'{}\s]/.test(content) || /^s([|/#,@]).*\1.*\1/.test(content)) return false;
  if (content[at + len] === "*" || content[at - 1] === "*") return true;
  // 'gpt-4|gpt-3|claude-[0-9]': names joined for grep
  if (/^[^|]+(?:\|[^|]+){2,}$/.test(content)) return true;
  return REGEX_SYNTAX.test(content);
}

/**
 * What opens a list literal right before its brace or parenthesis: []string{ (Go), new String[]{ and new List<string>{
 * (Java, C#), List.of(, Arrays.asList(, listOf( and setOf( (Java, Kotlin).
 */
const LIST_BRACE = /(?:\[\]\s*string|\bnew\s+[Ss]tring\s*\[\s*\]|\bnew\s*\[\s*\]|\bnew\s+(?:List|HashSet|SortedSet)\s*<\s*string\s*>\s*(?:\(\s*\))?)\s*$/;
const LIST_PAREN = /(?<![\w$.])(?:List\s*\.\s*of|Set\s*\.\s*of|Arrays\s*\.\s*asList|(?:mutable)?[lL]istOf|(?:mutable)?[sS]etOf|hashSetOf|arrayOf|arrayListOf)\s*$/;

/** The offset where a list literal starts (its type or its function included), or -1 when the bracket is not one. */
function listLiteralStart(text: string, b: Bracket): number {
  if (b.ch === "[") return b.open;
  const from = Math.max(0, b.open - 80);
  const m = (b.ch === "{" ? LIST_BRACE : LIST_PAREN).exec(text.slice(from, b.open));
  return m ? from + m.index : -1;
}

/**
 * Other languages: the string is an item of a list of plain strings (["gpt-4o-mini", "gpt-6-luna"], []string{...},
 * listOf(...)) with two model names or more, and the list is returned or assigned as a whole, not looped over or
 * passed to a call.
 */
function genericNameList(text: string, L: Lexed, str: StrTok, known: (s: string) => boolean): boolean {
  const b = L.enclosing(str.start);
  if (!b) return false;
  let v = nameLists.get(b);
  if (v === undefined) nameLists.set(b, (v = genericNameListAt(text, L, b, known)));
  return v;
}

/** Answers of genericNameList, one per bracket: a long list is read once, not once per name in it. */
const nameLists = new WeakMap<Bracket, boolean>();

function genericNameListAt(text: string, L: Lexed, b: Bracket, known: (s: string) => boolean): boolean {
  if (b.close < 0 || b.close - b.open > 40000) return false;
  const start = listLiteralStart(text, b);
  if (start < 0) return false;
  let names = 0;
  let k = b.open + 1;
  while (k < b.close) {
    const c = text.charCodeAt(k);
    if (c === 32 || c === 9 || c === 10 || c === 13 || c === 44) {
      k++;
      continue;
    }
    if (L.inComment(k)) {
      k = L.comByStart.get(k) ?? k + 1;
      continue;
    }
    const s = L.strByStart.get(k);
    if (!s || s.q === "/") return false;
    const v = text.slice(s.cs, s.ce);
    if (looksLikeModelName(v) || known(v)) names++;
    k = s.end;
  }
  const pre = text.slice(Math.max(lineStartOf(text, start), start - 120), start).trimEnd();
  // var openAIReasoningModelPrefixes = []string{"o1", ...}: a name that says the list recognises models needs one.
  if (names < 2 && !(names === 1 && /(?:prefix|pattern|exclude|deprecated|retired|supported|allowed)\w*\s*(?::[^=]*)?:?=$/i.test(pre))) return false;
  if (/(?:^|[^\w$])(?:in|of)$/.test(pre) || /fallback/i.test(pre)) return false;
  // MODELS = [...] that a loop goes over (MODELS.each, for m in models, range models): each name may be sent.
  const name = /([A-Za-z_]\w*)\s*(?::[^=]*)?:?=$/.exec(pre)?.[1];
  if (name) {
    const loops = new RegExp(`\\b(?:in|of|range)\\s+&?${name}\\b|\\b${name}\\s*\\.\\s*(?:each\\w*|map|flatMap|forEach|for_each|iter|into_iter|stream|concurrentMap)\\b`, "g");
    let m: RegExpExecArray | null;
    while ((m = loops.exec(text))) {
      // for _, prefix := range PREFIXES { if strings.HasPrefix(model, prefix): the loop compares each name.
      if (!LOOP_CHECK.test(text.slice(m.index + m[0].length, m.index + m[0].length + 160))) return false;
    }
  }
  return /(?:^|[^\w$])return$|[=:{[,]$|^$/.test(pre) && !/[!=<>]=$/.test(pre);
}

/** A loop body that starts by comparing the loop's name with another: it recognises models, it does not call them. */
const LOOP_CHECK = /^[^\n]*\n?\s*(?:if|return|case|when)\b[^\n]*(?:[Hh]asPrefix|[Hh]asSuffix|[Cc]ontains|EqualFold|[Ss]tarts_?[Ww]ith|[Ee]nds_?[Ww]ith|[Ee]quals|==)/;

/** The string is a key of a map literal: preceded by its bracket or a comma, followed by a colon and a value. */
function genericMapKey(text: string, L: Lexed, str: StrTok): boolean {
  if (!/^\s*:(?!:)/.test(text.slice(str.end, str.end + 12))) return false;
  const pe = L.trimTriviaEnd(0, str.start);
  const c = text[pe - 1];
  if (c !== "{" && c !== "," && c !== "[") return false;
  const b = L.enclosing(str.start);
  return !!b && (b.ch === "{" || b.ch === "[");
}

/** The string is the first argument written right after a message call: fmt.Errorf(", panic!(", throw new X(". */
function genericMessageCall(text: string, str: StrTok): boolean {
  return GENERIC_MESSAGE_CALL.test(text.slice(Math.max(lineStartOf(text, str.start), str.start - 200), str.start));
}

/**
 * A string in another language (Go, Rust, Java, Kotlin, Ruby, C#) that is compared or searched, never sent: an operand
 * of == or !=, an argument of a name check (strings.HasPrefix, starts_with, equals), a case label, or a match arm
 * pattern in Rust or Scala (`"gpt-4o" =>`) or Kotlin and Java (`"gpt-4o" ->`). A value a match arm returns is not
 * a check: it can be the model a call uses.
 */
function genericNameCheck(text: string, L: Lexed, str: StrTok, ext: string): boolean {
  let pe = str.start;
  while (pe > 0 && (text.charCodeAt(pe - 1) === 32 || text.charCodeAt(pe - 1) === 9)) pe--;
  if (/(?:==|!=)$/.test(text.slice(Math.max(0, pe - 3), pe))) return true;
  let ns = str.end;
  while (ns < text.length && (text.charCodeAt(ns) === 32 || text.charCodeAt(ns) === 9)) ns++;
  const after = text.slice(ns, ns + 30);
  if (/^[=!]=/.test(after) || /^\.\s*(?:equals|equalsIgnoreCase|contentEquals|eql\?)\s*\(/.test(after)) return true;
  const ls = lineStartOf(text, str.start);
  const pre = text.slice(ls, str.start);
  if (/^\s*case\b[^:\n]*$/.test(pre) || /^\s*when\b/.test(pre)) return true;
  const arm = ext === "rs" || ext === "scala" ? "=>" : ext === "kt" || ext === "kts" || ext === "java" ? "->" : undefined;
  if (arm) {
    const rest = text.slice(str.end, lineEndOf(text, str.end));
    const pattern = new RegExp(`^\\s*(?:\\|\\s*(?:"[^"\\n]*"|'[^'\\n]*')\\s*)*(?:,\\s*(?:"[^"\\n]*"\\s*)?)*(?:if\\b[^\\n]*?)?${arm === "=>" ? "=>" : "->"}`);
    if (/(?:^|[{,|])\s*$/.test(pre) && pattern.test(rest)) return true;
  }
  const br = L.enclosing(str.start);
  if (br && br.ch === "(") {
    const callee = /([A-Za-z_][\w]*[?!]?)\s*$/.exec(text.slice(Math.max(0, br.open - 80), br.open));
    if (callee && GENERIC_NAME_CHECK.test(callee[1]!)) return true;
  }
  // Markup (a <script> in an HTML page) has no brackets: read the call written right before the string.
  if (!br) {
    const callee = /([A-Za-z_][\w]*[?!]?)\s*\(\s*$/.exec(text.slice(Math.max(lineStartOf(text, str.start), str.start - 80), str.start));
    if (callee && GENERIC_NAME_CHECK.test(callee[1]!)) return true;
  }
  return false;
}

/**
 * Rust, Scala, Kotlin and Java: the string is what a match (or when) arm returns, and at least two other arms of the
 * same match return text that is not a model name. That match maps cases to display text (a preview, a label), so its
 * model arm is display text too. A match whose arms all return model names can pick the model a call uses: it stays.
 */
function displayArm(text: string, L: Lexed, str: StrTok, ext: string, known: (s: string) => boolean): boolean {
  const arrow = ext === "rs" || ext === "scala" ? "=>" : ext === "kt" || ext === "kts" || ext === "java" ? "->" : undefined;
  if (!arrow) return false;
  const armValue = (s: StrTok) => text.slice(Math.max(lineStartOf(text, s.start), s.start - 40), s.start).trimEnd().endsWith(arrow);
  if (!armValue(str)) return false;
  const br = L.enclosing(str.start);
  if (!br || br.ch !== "{") return false;
  // The model string itself is a model name, so counting every arm in the block once serves each model arm in it.
  let others = displayArms.get(br);
  if (others === undefined) {
    others = 0;
    for (const s of L.strings) {
      if (s.start <= br.open) continue;
      if (s.start >= br.close || others >= 2) break;
      if (s.q === "/" || L.enclosing(s.start) !== br || !armValue(s)) continue;
      const v = text.slice(s.cs, s.ce);
      if (!looksLikeModelName(v) && !known(v)) others++;
    }
    displayArms.set(br, others);
  }
  return others >= 2;
}

/** Non-model arm values counted per match block (see displayArm). */
const displayArms = new WeakMap<Bracket, number>();

/**
 * JS and TS: the model sits in code that is only compiled to test types. Either the line it is on (or where the call
 * around it starts) comes right after `// @ts-expect-error`, or it is inside a function named typeTests (or
 * ...TypeTests) that this file never calls. `// @ts-ignore` does not count: it silences an error on code that runs.
 */
function typeCheckAt(c: CodeFile, pos: number): boolean {
  const t = c.text;
  const starts = new Set<number>([lineStartOf(t, pos)]);
  for (let b = c.L.enclosing(pos), d = 0; b && d < 12; b = b.parent ?? undefined, d++) {
    if (b.ch === "{" && c.isBlock(b)) {
      if (c.cached(`typeTests\u0000${b.open}`, () => uncalledTypeTests(c, b!))) return true;
      continue;
    }
    if (d < 6) starts.add(lineStartOf(t, b.open));
  }
  for (const ls of starts) {
    if (ls === 0) continue;
    const prev = t.slice(lineStartOf(t, ls - 1), ls - 1);
    if (/^\s*(?:\/\/|\/\*)\s*@ts-expect-error\b/.test(prev)) return true;
  }
  return false;
}

/** A block that is the body of a function named typeTests or ...TypeTests, and nothing in the file calls it. */
function uncalledTypeTests(c: CodeFile, b: Bracket): boolean {
  const t = c.text;
  const head = t.slice(Math.max(0, b.open - 300), b.open);
  const m =
    /(?:function\s*\*?\s*([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*\([^)]*\)\s*(?::[^{]*)?|(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]*)?=\s*(?:async\s*)?(?:function\s*)?\([^)]*\)\s*(?::[^=]*)?(?:=>)?)\s*$/.exec(head);
  const name = m?.[1] ?? m?.[2];
  if (!name || !/^(?:typeTests?|[A-Za-z_$][\w$]*TypeTests?)$/.test(name)) return false;
  const re = new RegExp(`(?<![\\w$.])${name.replace(/\$/g, "\\$")}(?![\\w$])`, "g");
  let uses = 0;
  let mm: RegExpExecArray | null;
  while ((mm = re.exec(t))) {
    if (c.L.inComment(mm.index) || c.L.stringAt(mm.index)) continue;
    if (++uses > 1) return false;
  }
  return true;
}

/** Test calls that never run: it.skip, test.skip, describe.skip, xit, xtest, xdescribe, it.todo. */
const SKIPPED_TEST_CALLEE = /(?:^|\.)(?:skip|todo)$|^x(?:it|test|describe)$/;

/**
 * JS and TS tests: the model sits in a test that is skipped: inside it.skip(...) or a similar call, or inside a call
 * that is given `{ skip: true }` as an argument (testLLM(new Gemini({...}), { skip: true })).
 */
function skippedJsTestAt(c: CodeFile, pos: number): boolean {
  for (let b = c.L.enclosing(pos), d = 0; b && d < 16; b = b.parent ?? undefined, d++) {
    if (b.ch !== "(") continue;
    const callee = c.callee(b.open).text;
    if (!callee) continue;
    if (SKIPPED_TEST_CALLEE.test(callee)) return true;
    for (const e of c.entries(b, "js-call")) {
      const ob = c.L.brByOpen.get(e.start);
      if (!ob || ob.ch !== "{" || ob.close !== e.end - 1) continue;
      if (c.entries(ob, "js-object").some((x) => x.key === "skip" && c.valueText(x).trim() === "true")) return true;
    }
  }
  return false;
}

/**
 * The text with comments (and Python docstrings) blanked out, offsets and line breaks kept: what live-test checks
 * read. A key read or a mock named in a comment says nothing about what the test runs.
 */
function codeOnly(kind: FileKind, text: string, code: () => CodeFile, generic: () => Lexed | undefined): string {
  let L: Lexed | undefined;
  const ranges: Array<[number, number]> = [];
  if (kind === "py" || kind === "js" || kind === "json") {
    const c = code();
    L = c.L;
    if (kind === "py") for (const st of L.strings) if (c.isDocString(st)) ranges.push([st.start, st.end]);
  } else L = generic();
  if (!L) return text;
  for (const r of L.comments) ranges.push(r);
  if (!ranges.length) return text;
  ranges.sort((a, b) => a[0] - b[0]);
  let out = "";
  let at = 0;
  for (const [a, b] of ranges) {
    if (a < at) continue;
    out += text.slice(at, a) + text.slice(a, b).replace(/[^\r\n]/g, " ");
    at = b;
  }
  return out + text.slice(at);
}

/** The file text that provider hints read: comments (and Python docstrings, YAML comment lines) blanked out. */
function hintText(kind: FileKind, text: string, code: () => CodeFile, generic: () => Lexed | undefined): string {
  if (kind === "py" || kind === "js" || kind === "json" || kind === "generic") return codeOnly(kind, text, code, generic);
  if (kind === "yaml" || kind === "toml" || kind === "ini" || kind === "env") return text.replace(/^[ \t]*[#;][^\n]*/gm, "");
  return text;
}

/**
 * A platform the model ID's own form shows: Vertex AI writes versions after "@" (claude-haiku-4-5@20251001) and
 * names managed open models "...-maas"; Bedrock IDs start with a vendor ("anthropic.claude-...", "us.amazon.nova-...").
 * A provider prefix right before the ID shows it too: "vertex_ai/claude-...", "bedrock/anthropic...".
 */
function platformShape(model: string, text: string, end: number, start = end - model.length): string | undefined {
  if (/^@(?:\d{3,8}|latest)(?![\w-])/.test(text.slice(end, end + 12)) || /@\d{3,8}$/.test(text.slice(start, end)) || /-maas$/.test(model)) return "google-vertex";
  const before = text.slice(Math.max(0, start - 24), start);
  if (/(?:^|[^\w-])vertex_ai(?:_beta)?\/$/.test(before)) return "google-vertex";
  if (/(?:^|[^\w-])bedrock\/(?:converse\/|invoke\/)?$/.test(before)) return "aws-bedrock";
  if (/^(?:(?:us|eu|apac|global|jp|au|ca|us-gov)\.)?(?:anthropic|amazon|meta|cohere|ai21|mistral|deepseek|qwen|writer|openai|twelvelabs|stability|luma)\.[a-z]/.test(model)) return "aws-bedrock";
  return undefined;
}

/** Where a whole file sends its models: Azure only when its code builds an Azure client (or, in .env, sets Azure keys). */
function fileModeFor(kind: FileKind, text: string, code: () => CodeFile, generic: () => Lexed | undefined): Mode {
  let azure: boolean;
  switch (kind) {
    case "py":
    case "js":
      azure = codeSign(text, AZURE_CODE, () => code().L, AZURE_CALL);
      break;
    case "env":
      return ENV_AZURE.test(text) ? (ENV_OPENAI.test(text) ? "unclear" : "azure") : "openai";
    case "generic":
      azure = codeSign(text, AZURE_OTHER, generic, null);
      break;
    default:
      // JSON, YAML, TOML and INI describe many providers: only the block around a value can say Azure.
      return "openai";
  }
  return azure ? (OPENAI_FILE.test(text) ? "unclear" : "azure") : "openai";
}

/** SDKs of other providers that copy OpenAI's client shape (client.audio.translations.create). */
const OTHER_COMPAT_SDK: Array<[name: string, re: RegExp]> = [
  ["Groq", /^[ \t]*(?:from[ \t]+groq[ \t.]|import[ \t]+groq\b)|["']groq-sdk["']/m],
  ["Together AI", /^[ \t]*(?:from[ \t]+together[ \t.]|import[ \t]+together\b)|["']together-ai["']/m],
  ["Fireworks AI", /^[ \t]*(?:from[ \t]+fireworks[ \t.]|import[ \t]+fireworks\b)/m],
];

/** The other provider whose SDK this file uses, when it shows no sign of OpenAI's own client. */
function otherSdkOnly(text: string): string | undefined {
  if (OPENAI_FILE.test(text)) return undefined;
  return OTHER_COMPAT_SDK.find(([, re]) => re.test(text))?.[0];
}

/** Provider prefixes that send a model to the maker's own API or a router, never to Vertex AI or Bedrock. */
const ROUTE_PREFIX = /^(?:openrouter|anthropic|openai|gemini|deepseek|groq|mistral|together|together_ai|fireworks|fireworks_ai|xai|cohere|perplexity)$/i;

/** The first segment of a provider prefix chain right before the ID ("openrouter/anthropic/"), when it is a route. */
function prefixProvider(text: string, start: number): string | undefined {
  const m = /(?:^|[^\w./-])((?:[A-Za-z][\w.-]*\/)+)$/.exec(text.slice(Math.max(0, start - 64), start));
  const first = m?.[1]!.split("/")[0];
  return first && ROUTE_PREFIX.test(first) ? first.toLowerCase() : undefined;
}

/** A file dedicated to Vertex AI by its name: providers/vertex.js, vertexai/client.py, google_vertex.ts. */
const VERTEX_PATH = /(?:^|\/)(?:vertex|vertexai|vertex[-_]ai|google[-_]vertex(?:[-_]ai)?)(?:\/|\.[^/]+$)/i;

/** Model families whose weights anyone can download and run. A closed model (gpt-4o, claude) never runs on Ollama. */
const OPEN_WEIGHTS = /^(?:[\w.-]+\/)?(?:open-)?(?:mistral|mixtral|ministral|codestral|devstral|magistral|pixtral|gemma|llama|codellama|qwen|qwq|deepseek|phi|gpt-oss|granite|command-r|nomic|bge|yi-|falcon|smollm)/i;
/** Names of local model servers, and their default ports. */
const LOCAL_RUNTIME_NAME = /ollama|lm[-_ ]?studio|llama[-_.]?cpp|llamafile/i;
const LOCAL_RUNTIME_HOST = /^["'`]https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|host\.docker\.internal):(?:11434|1234)(?=[/"'`])/;

/**
 * The model at `pos` is set for a local model server: the name or key on its line names Ollama, LM Studio or
 * llama.cpp (lMStudioDefaultModelId = "..."), or the object around it points at a local server on Ollama's or LM
 * Studio's port ({ baseUrl: "http://localhost:11434", model: "..." }).
 */
function localRuntimeAt(c: CodeFile, text: string, pos: number): boolean {
  if (LOCAL_RUNTIME_NAME.test(text.slice(lineStartOf(text, pos), pos))) return true;
  const b = c.L.enclosing(pos);
  if (!b || b.ch === "[" || (b.ch === "{" && c.isBlock(b))) return false;
  const py = c.lang === "python";
  const entries = c.entries(b, b.ch === "(" ? (py ? "py-call" : "js-call") : py ? "py-dict" : "js-object");
  return entries.some((e) => e.key !== undefined && HOST_KEY.test(e.key) && LOCAL_RUNTIME_HOST.test(c.valueText(e).trim()));
}

/** An Azure deployment variable name: AZURE_OPENAI_DEPLOYMENT_NAME, AZURE_LLM_DEPLOYMENT, AZURE_DEPLOYMENT_ID. */
const AZURE_DEPLOY_VAR = /\bAZURE\w*DEPLOY/i;

/** Where one line sends its model, from the line itself: a name with Azure in it, the block around it, or the client. */
function lineMode(c: CodeFile, role: Role, text: string, m: ModelMatch): BlockMode | null {
  const name = role.t === "modelish" || role.t === "var" ? role.name : undefined;
  if (name && (/azure/i.test(name) || /(?:^|_)deployment(?:_?name|_?id)?$|(?:^d|[a-z]D)eployment(?:Name|Id)$/i.test(name))) return "azure";
  // A value set on, or the default of, an Azure deployment variable: os.environ["AZURE_OPENAI_DEPLOYMENT_NAME"] = "...",
  // os.getenv("AZURE_LLM_DEPLOYMENT", "..."), process.env.AZURE_OPENAI_DEPLOYMENT ?? "...". It names a deployment.
  if (AZURE_DEPLOY_VAR.test(text.slice(lineStartOf(text, m.start), m.start))) return "azure";
  const block = blockProvider(c, m.start);
  // The class or client the model is given to is a surer sign than an Azure name on a neighbour ("azure?").
  return block === "azure?" ? (roleMode(c, role, text, m) ?? block) : (block ?? roleMode(c, role, text, m));
}

/** True when a whole string is a model ID the dataset knows, alone or after provider prefixes ("openai/gpt-4o", "auto/openai/gpt-4o"). */
function knownModelIn(idx: ModelIndex): (s: string) => boolean {
  return (s) => {
    if (s.length > 120) return false;
    const ms = idx.findModels(s);
    return ms.length === 1 && ms[0]!.end === s.length && (ms[0]!.start === 0 || /^(?:[\w.-]+[/:]){1,3}$/.test(s.slice(0, ms[0]!.start)));
  };
}

/**
 * A model ID inside YAML stored in a JSON string (an exported workflow or app template). The string is decoded and the
 * line read with the YAML rules. Never edited: the text is escaped. Undefined when the string is not YAML.
 */
function embeddedYaml(c: CodeFile, text: string, m: ModelMatch, prefix: Mode | null): Inspected | null | undefined {
  const s = c.L.stringAt(m.start);
  if (!s || s.q !== '"' || s.ce - s.cs > 200_000) return undefined;
  const raw = text.slice(s.cs, s.ce);
  if ((raw.match(/\\n/g)?.length ?? 0) < 2) return undefined;
  let decoded: string;
  let at: number;
  try {
    decoded = JSON.parse(`"${raw}"`) as string;
    at = (JSON.parse(`"${text.slice(s.cs, m.start)}"`) as string).length;
  } catch {
    return undefined;
  }
  if (decoded.slice(at, at + (m.end - m.start)) !== text.slice(m.start, m.end)) return undefined;
  // YAML: two key lines or more, one of them a model, name or provider key.
  if ((decoded.match(/^[ \t]*(?:-[ \t]+)?[\w.-]+[ \t]*:(?:[ \t]|$)/gm)?.length ?? 0) < 2) return undefined;
  if (!/^[ \t]*(?:-[ \t]+)?(?:model|name|provider)[ \t]*:/m.test(decoded)) return undefined;
  const cc = yamlCtx(decoded, at);
  if (cc.comment) return null;
  if (cc.isKey) {
    const why = cc.tableKey ? "table" : "catalog";
    return { plan: (p) => (p.fineTuneId ? (preamble(p) ?? checkUsePlan(p)) : specialPlan(p, why)), strong: false, mode: prefix ?? "openai" };
  }
  if (cc.text) {
    const why = cc.text;
    return { plan: (p) => specialPlan(p, why), strong: false, mode: prefix ?? "openai" };
  }
  let mode: Mode = prefix ?? "openai";
  if (prefix === "azure" || cc.azureKey) mode = "azure";
  else if (!prefix && cc.block) mode = cc.block;
  const record = cc.record;
  return {
    plan: (p) => {
      if (record && !p.fineTuneId) return specialPlan(p, record);
      const pl = planConfig(cc, p);
      return pl.fixable ? checkUsePlan(p) : pl;
    },
    strong: !record && (cc.modelish || cc.azureKey),
    mode,
    proven: true,
  };
}

/** A string that is an object or dict key: `{` or `,` before it, `:` after it. A cheap check for bulk files. */
function objectKey(c: CodeFile, s: StrTok): boolean {
  const t = c.text;
  const ns = c.L.skipTrivia(s.end, t.length);
  if (t.charCodeAt(ns) !== 58 || t.charCodeAt(ns + 1) === 58) return false;
  const pe = c.L.trimTriviaEnd(0, s.start);
  const prev = t.charCodeAt(pe - 1);
  return (prev === 123 || prev === 44) && c.L.enclosing(s.start)?.ch === "{";
}

/** JSON: the string is an item of a list of plain strings that an object key holds, and the key is not a model setting. */
function jsonNameListItem(c: CodeFile, s: StrTok): boolean {
  const b = c.L.enclosing(s.start);
  const o = b?.parent;
  if (!b || b.ch !== "[" || !o || o.ch !== "{") return false;
  return c.cached(`jsonList\u0000${b.open}`, () => {
    const holder = c.entries(o, "js-object").find((e) => e.valueStart <= b.open && b.close < e.valueEnd);
    if (!holder?.key || /^(?:model|default_?model\w*|defaultModel\w*)$|fallback/i.test(holder.key)) return false;
    const items = c.entries(b, "js-call");
    return items.length > 0 && items.every((e) => {
      const st = c.L.strByStart.get(e.start);
      return !!st && st.end === e.end;
    });
  });
}

/**
 * True for a string in the "scripts" object of package.json, unless it is a command that passes a model flag
 * (`--model gpt-4o`). Script names and commands name files and tasks, not models.
 */
function inScripts(c: CodeFile, pos: number): boolean {
  const s = c.L.stringAt(pos);
  const b = c.L.enclosing(pos);
  if (!s || !b || b.ch !== "{" || !b.parent || b.parent.parent) return false;
  const top = c.entries(b.parent, "js-object");
  const holder = top.find((e) => e.valueStart === b.open);
  if (holder?.key !== "scripts") return false;
  return !SETTING_CUE.test(c.text.slice(s.cs, pos));
}

/**
 * The one manual step for a file with more than BULK_MATCHES model mentions. Every match gets the same step (same
 * line and text), so planFixes lists it once.
 */
function bulkStep(matches: readonly ModelMatch[]): (p: PlanCtx) => Plan {
  const pos = matches[0]!.start;
  const message =
    `Not changed: this file mentions retiring model IDs ${matches.length} times, so Breakdate does not check each line. ` +
    `It looks like data (a table, a list or saved results). If it sets the models your app calls, change them by hand.`;
  const one: Plan = { fixable: false, edits: [], manual: [{ pos, ruleId: STEP.checkUse, message }], risks: [] };
  return (p) => {
    // Fine-tune IDs keep their own rescue step.
    if (p.fineTuneId) return preamble(p) ?? one;
    // A redirect keeps answering calls: a change, with its own message, as in any other file.
    const pre = redirectOf(p.event) ? preamble(p) : null;
    if (pre?.severity === "changes") return { ...one, severity: "changes", message: pre.message };
    return one;
  };
}

/** Shell and template joins around a config value: "${PREFIX}gpt-4o", "gpt-4o${SUFFIX}", "gpt-4o%s". */
function composedAround(text: string, start: number, end: number): boolean {
  const before = text.charCodeAt(start - 1);
  const after = text.charCodeAt(end);
  return before === 125 || after === 36 || after === 123 || after === 37;
}

/** Azure or OpenAI from the client a call uses, the framework class, or the Vercel provider. Null when the line does not say. */
function roleMode(c: CodeFile, role: Role, text: string, m: ModelMatch): Mode | null {
  const fromClients = (kinds: Array<"azure" | "openai" | "unknown">): Mode | null => {
    if (kinds.length && kinds.every((k) => k === "azure")) return "azure";
    if (kinds.length && kinds.every((k) => k === "openai")) return "openai";
    return null;
  };
  switch (role.t) {
    case "sdk":
      return fromClients([c.clientOf(role.call).kind]);
    case "var":
      return fromClients(role.calls.map((x) => c.clientOf(x).kind));
    case "call": {
      const label = role.call.label;
      if (/(?:^|\.)(?:AzureChatOpenAI|AzureOpenAI|AzureAI\w*(?:Completions|Chat)\w*Model)$/.test(label)) return "azure";
      // Agno's OpenAIChat(id=...) and OpenAIResponses(id=...) call OpenAI's own API.
      if (/(?:^|\.)(?:OpenAIChat|OpenAIResponses)$/.test(label)) return "openai";
      if (label === "Vercel AI SDK" || /(?:^|\.)ChatOpenAI$/.test(label)) {
        const before = text.slice(Math.max(0, m.start - 40), m.start);
        if (/\bazure(?:\.\w+)?\(\s*["'`]$/.test(before)) return "azure";
        if (/\bopenai(?:\.\w+)?\(\s*["'`]$/.test(before) || /ChatOpenAI$/.test(label)) return "openai";
      }
      return null;
    }
    default:
      return null;
  }
}

/** Finding message for a model match. A plain Azure name with versions on other dates names the version that retires first. */
function modelText(model: string, e: BreakEvent, daysLeft: number, platform: string | undefined): string {
  const vs = plainVersions(e, model);
  if (vs) return azureVersionMessage(model, vs, e, daysLeft, e.replacements?.[0]);
  return modelMessage(model, e, daysLeft, e.replacements?.[0], platform);
}

function constPlan(p: PlanCtx, name: string): Plan {
  return {
    fixable: false,
    edits: [],
    manual: [
      {
        pos: p.start,
        ruleId: STEP.checkUse,
        message: `Not changed: ${name} is the SDK's name for ${p.model}. Replace it with the model ID "${p.target.model}" and set reasoning effort to "none" in the request.`,
        docsUrl: LUNA_DOCS_URL,
      },
    ],
    risks: [],
  };
}

function inWindow(daysLeft: number, withinDays: number | undefined): boolean {
  return withinDays === undefined || daysLeft < 0 || daysLeft <= withinDays;
}

export function findingKey(f: { file: string; line: number; column: number; eventId: string; ruleId: string }): string {
  return `${f.file}\u0000${f.line}\u0000${f.column}\u0000${f.eventId}\u0000${f.ruleId}`;
}

function targetFor(e: BreakEvent, override: string | undefined): Target {
  const base = e.replacements?.[0] ?? LUNA_MODEL;
  if (override && hasLunaRule(e)) {
    const t: Target = { model: override, luna: override === LUNA_MODEL, override };
    const known = [...new Set([...(e.replacements ?? []), ...Object.keys(OVERRIDE_RULES)])];
    if (!known.includes(override)) t.invalid = known;
    return t;
  }
  return { model: base, luna: base === LUNA_MODEL };
}

interface Tracked {
  finding: Finding;
  intent?: Intent;
  luna: boolean;
  risks: Finding[];
}

/**
 * Prefixes of services that serve OpenAI's models with their own dates: GitHub Models (github/gpt-4o), GitHub Copilot,
 * ChatGPT's Codex backend and OpenCode.
 */
const OTHER_SERVICE = /(?:^|[^\w./-])(github(?:_models|_copilot)?|copilot|codex|opencode)\/(?:[\w.-]+\/)?$/i;

function emitSites(out: FileAnalysis, sites: Site[], env: Env, coords: Coords): Tracked[] {
  const { li, opts, idx, ctx } = env;
  const filePath = env.path;
  const seenRisk = new Set<string>();
  const tracked: Tracked[] = [];
  /** analysed-text offset of the first model mention in test code, where a live test file's one step sits */
  let firstTest: number | undefined;
  for (const s of sites) {
    const { m } = s;
    const repStart = m.fineTune ? m.fineTune.start : m.start;
    const rawStart = coords.start(repStart);
    const long = li.lineLength(rawStart) > MAX_LINE_CHARS;
    if (long && env.minified()) continue;
    const info = s.inspect();
    if (!info) continue;
    if (!info.strong && isGenericId(m.model)) continue;
    // A generic ID inside a path or URL ("cache/whisper/models") names a folder, not a model.
    if (isGenericId(m.model) && inPath(s.text, m)) continue;
    let mode = info.mode;
    const family = openaiFamily(idx.byModel.get(m.model) ?? [], m.model);
    // A file that builds an Azure client, or a sibling Azure key, says nothing sure about another maker's model.
    if (mode === "azure" && (!info.proven || info.weakAzure) && !family) mode = "unclear";
    // The ID's own shape can show the platform: claude-haiku-4-5@20251001 is Vertex AI's form, anthropic.claude-... Bedrock's.
    let hints = env.hints();
    const shape = platformShape(m.model, s.text, m.end, m.start) ?? env.linePlatform?.(m.start);
    const routed = shape ? undefined : prefixProvider(s.text, m.start);
    if (shape && !hints.providers.has(shape)) hints = { providers: new Set([...hints.providers, shape]), firstParty: hints.firstParty };
    // "gemini/gemini-2.5-flash", "openrouter/anthropic/claude-3-5-haiku": a provider prefix names where the line goes,
    // whatever platform the rest of the file uses. The maker's own date applies.
    else if (routed) {
      const providers = new Set([...hints.providers].filter((x) => !PLATFORMS.has(x)));
      if (routed === "gemini") providers.add("google");
      hints = { providers, firstParty: true };
    }
    let sel = selectEvents(idx, m.model, mode, hints);
    // The project's Bicep or Terraform names the version it deploys: that version's date applies, not the earliest one.
    let pin: string | undefined;
    const pins = mode === "azure" && sel.events.some((e) => plainVersions(e, m.model)) ? (opts.project?.azureVersions(m.model) ?? []) : [];
    if (pins.length && !pins.some((v) => sel.events.some((e) => e.versions?.includes(v)))) {
      const dated = pins.flatMap((v) => selectEvents(idx, `${m.model}-${v}`, "azure", hints).events.map((e) => ({ v, e }))).sort((a, b) => (a.e.date < b.e.date ? -1 : 1));
      sel = { events: dated.length ? [dated[0]!.e] : [] };
      pin = dated[0]?.v;
    }
    const live = sel.events
      .map((e) => ({ e, daysLeft: daysBetween(opts.today, e.date) }))
      .filter((x) => inWindow(x.daysLeft, opts.withinDays));
    if (live.length === 0) continue;
    const line = li.line(rawStart);
    const column = li.column(rawStart);
    const matchText = s.text.slice(m.start, m.end);
    const inTest = !!env.testAt?.(rawStart);
    if (inTest && firstTest === undefined) firstTest = m.start;
    for (const { e, daysLeft } of live) {
      const target = targetFor(e, opts.override);
      const p: PlanCtx = {
        start: m.start,
        end: m.end,
        matchText,
        model: m.model,
        event: e,
        target,
        azure: info.mode !== "openai",
        azureSure: mode === "azure",
        today: opts.today,
        swapOnly: !!opts.swapModelOnly,
        syntax: env.syntax,
      };
      if (m.fineTune) {
        p.fineTuneId = m.fineTune.id;
        p.afterFineTune = s.text.slice(m.fineTune.end, m.fineTune.end + 4);
      }
      let pl: Plan = ctx === "docs" ? { fixable: false, edits: [], manual: [], risks: [] } : info.plan(p);
      if (pl.fixable && long) pl = checkUsePlan(p, "long");
      if (pl.fixable && env.noEdit) pl = testDataPlan(p);
      // A migration that has run, but its column default is still the live one: new rows get this model.
      const liveDefault = env.dataKind === "history" && pl.severity !== "info" && !!env.liveDefault?.(m.start);
      if (liveDefault) pl = liveDefaultPlan(p);
      // litellm's mock_response answers the call itself: nothing reaches the provider.
      if (pl.severity !== "info" && env.mocked?.(m.start)) pl = specialPlan(p, "mock");
      // Ollama or LM Studio runs the model on the machine: the vendor's API shutdown does not stop it.
      if (info.local && OPEN_WEIGHTS.test(m.model) && pl.severity !== "info" && e.kind === "model-retirement" && !m.fineTune) {
        pl = { fixable: false, edits: [], manual: [], risks: [], severity: "info", message: localRuntimeMessage(m.model, e, daysLeft) };
      }
      if (sel.azureMaybe) {
        pl = { fixable: false, edits: [], manual: [], risks: [], severity: "info", message: azureMaybeMessage(m.model, e, daysLeft, !!env.bothClients, !family) };
      }
      // Only a cloud platform lists the model and nothing here shows that platform: its date is a note, never a break.
      if (sel.platformOnly && sel.platform && pl.severity !== "info" && PLATFORMS.has(e.provider) && e.kind === "model-retirement") {
        pl = { fixable: false, edits: [], manual: [], risks: [], severity: "info", message: platformNoteMessage(m.model, e, daysLeft, sel.platform) };
      }
      // Every OpenAI client here talks to a custom endpoint: OpenAI's date applies only if that endpoint is OpenAI's.
      if (e.provider === "openai" && mode !== "azure" && pl.severity !== "info" && !m.fineTune) {
        const host = REUSED_NAME.test(m.model) ? env.siblingHost?.(m.start) : undefined;
        const other = OTHER_SERVICE.exec(s.text.slice(Math.max(0, m.start - 48), m.start))?.[1];
        const where = env.customEndpoint?.() ?? (host && `the base URL is ${host}`) ?? (other && `the prefix is ${other}/`);
        if (where) pl = { fixable: false, edits: [], manual: [], risks: [], severity: "info", message: customEndpointMessage(m.model, e, daysLeft, where) };
      }
      // Recordings, migrations that ran, data files and translations keep working whatever the line looks like.
      let note: string | undefined;
      // Images and patches never hold this project's settings: every line in them gets their note.
      if (env.dataKind && !liveDefault && (pl.severity !== "info" || env.dataKind === "image" || env.dataKind === "patch")) pl = specialPlan(p, env.dataKind);
      else if (inTest && pl.severity !== "info") {
        if (env.live?.(rawStart)) {
          pl = { ...liveTestPlan(firstTest ?? m.start), risks: pl.risks.map((r) => ({ ...r, fixable: false })), severity: pl.severity, message: pl.message };
        }
        else {
          // A test with no sign of a live call: shown, not counted as a break, no step.
          pl = testTierPlan();
          note = livePath(normalizePath(env.path)) ? TEST_TIER_NOTE_INTEGRATION : TEST_TIER_NOTE;
        }
      }
      // No call to a provider, no model call around it: the name may be a list, sample data or dead code.
      const check = !note && ctx !== "docs" && !m.fineTune && pl.severity !== "info" && !pl.fixable && !(inTest && env.live?.(rawStart)) && !!info.proof && !info.proof();
      if (check) {
        pl = checkPlan();
        note = CHECK_NOTE;
      }
      const platform = sel.platform && platformLabel(e.provider) === sel.platform ? sel.platform : undefined;
      // The Azure note goes into the finding's own message: one row per line.
      let azureNote = "";
      if (pl.message === undefined && !note) {
        if (sel.azureDiffers && e.provider === "openai") azureNote = ` ${azureMessage(m.model)}`;
        else if (sel.mixed && e.kind === "model-retirement") azureNote = ` ${mixedAzureMessage(m.model, sel.mixed.openai, sel.mixed.azure)}`;
        else if (sel.earlier && e.kind === "model-retirement") azureNote = ` ${platformEarlierNote(m.model, sel.earlier, platformLabel(sel.earlier.provider) ?? sel.earlier.provider)}`;
      }
      const f: Finding = {
        ruleId: m.fineTune ? RULE.fineTune : RULE.modelId,
        eventId: e.id,
        file: filePath,
        line,
        column,
        match: m.fineTune ? m.fineTune.id : matchText,
        model: m.model,
        date: e.date,
        daysLeft,
        severity: pl.severity ?? severityFor(e),
        context: inTest ? "test" : ctx,
        message:
          (pl.message ?? (m.fineTune ? fineTuneMessage(m.model, e, daysLeft) : pin ? azureVersionMessage(m.model, [pin], e, daysLeft, e.replacements?.[0], true) : modelText(m.model, e, daysLeft, platform))) +
          (note ? ` ${note}` : "") +
          azureNote,
        fixable: !m.fineTune && pl.fixable,
        confidence: e.confidence,
      };
      if (e.replacements?.[0]) f.replacement = e.replacements[0];
      if (m.fineTune) f.fineTune = true;
      if (check) f.check = true;
      if (e.sources[0]) f.docsUrl = e.sources[0].url;
      out.findings.push(f);
      const rec: Tracked = { finding: f, luna: hasLunaRule(e) && !m.fineTune && pl.severity === undefined, risks: [] };
      if (ctx !== "docs") {
        const intent: Intent = {
          key: findingKey(f),
          file: filePath,
          edits: pl.edits.map((x) => ({
            file: filePath,
            start: coords.start(x.start),
            end: x.end > x.start ? coords.end(x.end) : coords.start(x.start),
            newText: coords.encode(x.newText),
            ruleId: x.ruleId,
          })),
          manual: pl.manual.map((x) => {
            const st: ManualStep = { file: filePath, line: li.line(coords.start(x.pos)), message: x.message, ruleId: x.ruleId };
            if (x.docsUrl) st.docsUrl = x.docsUrl;
            return st;
          }),
        };
        if (pl.needs?.length) intent.needs = pl.needs;
        out.intents.push(intent);
        rec.intent = intent;
      }
      tracked.push(rec);
      for (const r of pl.risks) {
        const rp = coords.start(r.pos);
        const key = `${rp}:${r.rule}`;
        if (seenRisk.has(key)) continue;
        seenRisk.add(key);
        const rf: Finding = {
          ruleId: r.rule,
          eventId: e.id,
          file: filePath,
          line: li.line(rp),
          column: li.column(rp),
          match: r.param,
          model: m.model,
          date: e.date,
          daysLeft,
          severity: "changes",
          context: inTest ? "test" : ctx,
          message: riskMessage(r.rule, r.param, target.model, r.fixable && pl.fixable, !!pl.aiSdk),
          replacement: target.model,
          fixable: r.fixable && pl.fixable,
          confidence: e.confidence,
          docsUrl: LUNA_DOCS_URL,
        };
        out.findings.push(rf);
        rec.risks.push(rf);
      }
    }
  }
  return tracked;
}

/**
 * A Batch API input file must use one model for every request (OpenAI batch guide). Change every request
 * or none: if any affected request cannot be fixed, no line is edited and one manual step covers the file.
 */
function batchAsOneUnit(tracked: Tracked[], file: string): void {
  const luna = tracked.filter((t) => t.luna);
  if (luna.length === 0 || luna.every((t) => t.finding.fixable)) return;
  const message =
    `Not changed: a Batch API file must use one model for every request, and Breakdate cannot change all of them safely. ` +
    `Change every request to ${luna[0]!.finding.replacement ?? LUNA_MODEL} and set reasoning effort to "none" in each body.`;
  for (const t of luna) {
    t.finding.fixable = false;
    for (const r of t.risks) r.fixable = false;
    if (t.intent) {
      t.intent.edits = [];
      t.intent.manual = [{ file, line: 1, message, docsUrl: "https://developers.openai.com/api/docs/guides/batch", ruleId: STEP.blocked }];
      delete t.intent.needs;
    }
  }
}

function jsonEscape(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t");
}

/** A code cell of a notebook: its source, where it starts in the joined source of all code cells, and its raw offsets. */
interface CodeCell {
  src: string;
  at: number;
  coords: Coords;
  /** %%bash and other cell magics: the whole cell is another language */
  magic: boolean;
  code: () => CodeFile;
}

/** Shell and magic lines (%env, !python ...), and cells in another language, are not read as Python or JS. */
function shellAt(cell: CodeCell, pos: number): boolean {
  return cell.magic || /^\s*[%!]/.test(cell.src.slice(lineStartOf(cell.src, pos), lineEndOf(cell.src, pos)));
}

/** A shell or magic line with a "#" comment before the position. */
function shellComment(src: string, pos: number): boolean {
  return /(?:^|\s)#/.test(src.slice(lineStartOf(src, pos), pos).replace(/(["'])(?:\\.|(?!\1).)*\1/g, ""));
}

function analyzeNotebook(file: VirtualFile, path: string, idx: ModelIndex, opts: AnalyzeOptions): FileAnalysis | null {
  const raw = file.content;
  const named = idx.findModels(raw).length > 0;
  if (!named && !idx.detects.length && !idx.endpointEvents.length) return null;
  let parsed: ReturnType<typeof notebookCells> | undefined;
  try {
    parsed = notebookCells(raw);
  } catch {
    if (!named) return null;
  }
  const lang: Lang = parsed && /javascript|typescript|deno/.test(parsed.language) ? "js" : "python";
  // Endpoints and detect rules read all code cells as one text: the client is usually built in the first cell and
  // called in a later one. Comments and strings are read cell by cell, so a shell line in one cell cannot upset another.
  const cells: CodeCell[] = [];
  let joined = "";
  for (const cell of parsed?.cells ?? []) {
    if (cell.type !== "code" || !cell.source) continue;
    const src = cell.source;
    const last = (cell.rawPos[cell.rawPos.length - 1] ?? 0) + 1;
    let cf: CodeFile | undefined;
    cells.push({
      src,
      at: joined.length,
      magic: /^\s*%%/.test(src),
      coords: {
        start: (x) => (x < cell.rawPos.length ? cell.rawPos[x]! : last),
        end: (x) => (x > 0 && x - 1 < cell.rawEnd.length ? cell.rawEnd[x - 1]! : last),
        encode: jsonEscape,
      },
      code: () => {
        if (!cf) {
          cf = new CodeFile(src, lang);
          cf.knownModel = knownModelIn(idx);
        }
        return cf;
      },
    });
    joined += `${src}\n`;
  }
  const endpoints = cells.length ? [...(idx.endpointEvents.length ? idx.findEndpoints(joined) : []), ...(idx.detects.length ? idx.findDetects(path, joined) : [])] : [];
  if (!named && endpoints.length === 0) return null;
  const li = new LineIndex(raw);
  const out: FileAnalysis = { findings: [], intents: [] };
  const azureFile = codeSign(raw, AZURE_CODE, () => undefined, null);
  const fileMode: Mode = azureFile ? (OPENAI_FILE.test(raw) ? "unclear" : "azure") : "openai";
  let hints: Hints | undefined;
  const baseEnv = {
    path: file.path,
    ctx: "notebook" as FileContext,
    li,
    opts,
    idx,
    hints: () => (hints ??= fileHints(raw)),
    minified: () => false,
    noEdit: TEST_DATA_DIR.test(path),
  };
  if (!parsed) {
    // Not valid JSON: report what we see, change nothing.
    const sites: Site[] = idx.findModels(raw).map((m) => ({
      m,
      text: raw,
      inspect: () => ({
        plan: (p: PlanCtx) => preamble(p) ?? { fixable: false, edits: [], manual: [], risks: [] },
        strong: false,
        mode: fileMode,
      }),
    }));
    emitSites(out, sites, { ...baseEnv, syntax: "python" }, IDENTITY);
    return out;
  }
  const syntax: Syntax = lang === "js" ? "js" : "python";
  let uses: boolean | undefined;
  /** Reads one model mention in a cell; `m` holds offsets in the cell's source. */
  const inspectCell = (cell: CodeCell, m: ModelMatch, bulk?: (p: PlanCtx) => Plan): Inspected | null => {
    const { src, coords } = cell;
    const prefix = prefixMode(src, m.start);
    const base: Mode = prefix ?? fileMode;
    const cf = cell.code();
    if (bulk) {
      if (cf.L.inComment(m.start)) return null;
      const s = cf.L.stringAt(m.start);
      if (!cell.magic && (!s || s.q === "/" || cf.isDocString(s))) return null;
      return { plan: bulk, strong: false, mode: base };
    }
    if (shellAt(cell, m.start)) {
      // Shell and magic lines: report unless commented out, never edit.
      if (shellComment(src, m.start)) return null;
      return {
        plan: (p: PlanCtx) => preamble(p) ?? checkUsePlan(p),
        strong: /model/i.test(src.slice(lineStartOf(src, m.start), m.start)),
        mode: base,
      };
    }
    const role: Role = cf.role(m.start);
    if (role.t === "comment" || role.t === "bare") return null;
    const rawOk = raw.slice(coords.start(m.start), coords.end(m.end)) === src.slice(m.start, m.end);
    const lm = prefix ?? lineMode(cf, role, src, m);
    return {
      plan: (p: PlanCtx) => {
        const pl = planCode(cf, role, { ...p, inline: true }, { json: false, inline: true });
        return rawOk ? pl : { ...pl, fixable: false, edits: [] };
      },
      strong: isStrongRole(role),
      mode: lm === "azure?" ? "azure" : (lm ?? fileMode),
      proven: lm !== null,
      weakAzure: lm === "azure?",
      proof: () => provenRole(cf, role, m.start, path, opts.project, () => (uses ??= usesProvider(joined, lang))),
    };
  };
  for (const cell of cells) {
    const ms = named ? idx.findModels(cell.src) : [];
    if (!ms.length) continue;
    const bulk = ms.length > BULK_MATCHES ? bulkStep(ms) : undefined;
    const sites: Site[] = ms.map((m) => ({ m, text: cell.src, inspect: () => inspectCell(cell, m, bulk) }));
    emitSites(out, sites, { ...baseEnv, syntax }, cell.coords);
  }
  if (endpoints.length) {
    /** the cell that holds an offset of the joined source, and the offset in that cell */
    const cellAt = (pos: number): [CodeCell, number] => {
      let k = cells.length - 1;
      while (k > 0 && cells[k]!.at > pos) k--;
      return [cells[k]!, pos - cells[k]!.at];
    };
    emitEndpoints(out, endpoints, {
      file: file.path,
      path,
      ctx: "notebook",
      text: joined,
      opts,
      syntax,
      place: (pos) => {
        const [cell, x] = cellAt(pos);
        const at = cell.coords.start(x);
        return { line: li.line(at), column: li.column(at) };
      },
      skip: (ep) => {
        const [cell, x] = cellAt(ep.start);
        if (shellAt(cell, x)) return shellComment(cell.src, x);
        const cf = cell.code();
        return cf.L.inComment(x) || namedInText(cf, cell.src, x, ep.chain);
      },
      routeList: (pos) => {
        const [cell, x] = cellAt(pos);
        return !shellAt(cell, x) && cell.code().routeList(x);
      },
      fileMode,
      inspectAt: (m) => {
        // Plans read offsets in the cell's own source.
        const [cell, start] = cellAt(m.start);
        const end = start + (m.end - m.start);
        const info = inspectCell(cell, { ...m, start, end });
        return info && { ...info, plan: (p) => info.plan({ ...p, start, end }) };
      },
      noSteps: false,
    });
  }
  return out;
}
