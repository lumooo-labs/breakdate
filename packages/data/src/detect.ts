// Small builders for `detect` rules (see DetectRule in types.ts). Core compiles each pattern with flags "gm":
// case-sensitive, ^ and $ at line ends, no "u" flag. Comments in code and config files are never reported by
// core, but files that core cannot lex (requirements.txt, go.mod, XML, Gradle) need patterns that skip
// commented lines on their own. Every rule here must match only code that uses the named service.
import type { DetectRule } from "./types.js";

/** Regex source written without double escaping: re`\bfoo\.bar` is the string "\\bfoo\\.bar". */
export const re = String.raw;

/** Characters that need a backslash in a regex. */
export function esc(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

/**
 * Text within `chars` characters before or after the match. Bounded on purpose: an unbounded look across a whole
 * file costs time for every match, and a data file can hold thousands of them.
 */
export function near(source: string, chars = 4000): string {
  return `(?:(?<=(?:${source})[\\s\\S]{0,${chars}})|(?=[\\s\\S]{0,${chars}}(?:${source})))`;
}

/** No text matching `source` within `chars` characters before or after the match. */
export function notNear(source: string, chars = 4000): string {
  return `(?<!(?:${source})[\\s\\S]{0,${chars}})(?![\\s\\S]{0,${chars}}(?:${source}))`;
}

/** A host name, matched whole: "api.example.com" in "https://api.example.com/v1", not in "api.example.com.evil". */
export function host(hostPattern: string, label: string): DetectRule {
  return { pattern: `(?<![\\w.-])(?:${hostPattern})(?![\\w-]|\\.\\w)`, label };
}

/**
 * A host under any subdomain, such as "my-app.gadget.app". Written with its scheme, the whole URL is the match;
 * written bare, the match starts at the dot. Each form starts with literal text, so files without it cost little.
 */
export function subdomainHost(hostPattern: string, label: string, tail = "(?![\\w-]|\\.\\w)"): DetectRule {
  return { pattern: `https?://[a-z0-9-]+\\.(?:${hostPattern})${tail}|\\.(?:${hostPattern})${tail}(?<=[a-z0-9]\\.(?:${hostPattern}))`, label };
}

/** The same rules, marked as a change to check rather than a break (see DetectRule.severity). */
export function asChange(rules: DetectRule[]): DetectRule[] {
  return rules.map((r) => ({ ...r, severity: "changes" as const }));
}

/** A dependency key in package.json, such as "@instantdb/react": "^0.17.0". `names` is regex source. */
export function npmDep(names: string, label: string): DetectRule {
  return { files: "package.json", pattern: `"(?:${names})"\\s*:`, label };
}

/** A dependency key in composer.json, such as "lemonsqueezy/laravel": "^1.5". */
export function composerDep(names: string, label: string): DetectRule {
  return { files: "composer.json", pattern: `"(?:${names})"\\s*:`, label };
}

/**
 * A Python requirement: a line in requirements*.txt ("praw==7.8.1", "praw>=7", "praw"), and a dependency string or
 * Poetry key in pyproject.toml ("praw>=7.8", praw = "^7.8"). A commented line never matches.
 */
export function pypiDep(names: string, label: string): DetectRule[] {
  const after = `(?=[ \\t]*(?:[=<>!~;@\\[]|$))`;
  return [
    { files: "requirements*.txt", pattern: `^(?:${names})${after}`, label },
    { files: "pyproject.toml", pattern: `(?:^|(?<=["']))(?:${names})(?=[ \\t]*(?:[=<>!~;@\\[]|["']))`, label },
  ];
}

/** A module path in go.mod, on a require line or inside a require block. */
export function goMod(modules: string, label: string): DetectRule {
  return { files: "go.mod", pattern: `^[ \\t]*(?:require[ \\t]+)?(?:${modules})(?:/v\\d+)?[ \\t]+v\\d`, label };
}

/** A runner label in a GitHub Actions workflow, anywhere but a comment: runs-on, a matrix list or an include. */
export function workflowLabel(labelPattern: string, label: string, skipRunsOnLines = false): DetectRule[] {
  // Look-behinds that scan back sit after the label, so they only run where the label matched.
  const pattern = `(?<![\\w.-])(?:${labelPattern})(?![\\w.-])${skipRunsOnLines ? "(?<!runs-on:[^\\n]*)" : ""}`;
  return [
    { files: ".github/workflows/*.yml", pattern, label },
    { files: ".github/workflows/*.yaml", pattern, label },
  ];
}

/** An App Engine standard runtime in app.yaml: a top-level "runtime: python311" line. */
export function appEngineRuntime(runtimes: string, label: string): DetectRule {
  return { files: "app.yaml", pattern: `^runtime:[ \\t]*["']?(?:${runtimes})["']?(?=[ \\t]*(?:#|$))`, label };
}

/** An extension ID in the "recommendations" list of .vscode/extensions.json. */
export function vscodeRecommendation(idPattern: string, label: string): DetectRule {
  return { files: ".vscode/extensions.json", pattern: `"(?:${idPattern})"(?<="recommendations"\\s*:\\s*\\[[^\\]]*)`, label };
}
