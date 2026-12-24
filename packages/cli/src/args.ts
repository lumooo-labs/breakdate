// A small, strict argument parser. Node's util.parseArgs is not used so messages stay plain and the
// behaviour is the same on every Node version we support.
import { UsageError } from "./config.js";
import { closest } from "./util.js";

export type OptType = "boolean" | "string" | "list";

export interface OptSpec {
  name: string;
  type: OptType;
  short?: string;
  /** Shown in "needs a value" errors, e.g. "like 90d". */
  example?: string;
}

export type OptValue = boolean | string | string[];

export interface Parsed {
  opts: Record<string, OptValue | undefined>;
  positionals: string[];
}

/**
 * --all for check and fix: print every line. The default text output is a summary that fits on one screen.
 * Machine formats (--json, --sarif, --markdown) always hold every line, so --all does not change them.
 */
export const ALL_OPT: OptSpec = { name: "all", type: "boolean" };

/** Options every command accepts. */
export const COMMON_OPTS: OptSpec[] = [
  { name: "help", type: "boolean", short: "h" },
  { name: "no-color", type: "boolean" },
  { name: "quiet", type: "boolean", short: "q" },
];

/**
 * Parse argv for one command. Accepts --name value, --name=value, -x short flags and "--" to end options.
 * List options may repeat. Unknown options and missing values throw a UsageError.
 */
export function parseArgs(argv: readonly string[], specs: readonly OptSpec[], command: string): Parsed {
  const all = [...specs, ...COMMON_OPTS.filter((c) => !specs.some((s) => s.name === c.name))];
  const byName = new Map(all.map((s) => [s.name, s]));
  const byShort = new Map(all.filter((s) => s.short).map((s) => [s.short!, s]));
  const opts: Record<string, OptValue | undefined> = {};
  const positionals: string[] = [];
  const where = command ? `breakdate ${command}` : "breakdate";

  const takeValue = (spec: OptSpec, inline: string | undefined, i: number): { value: string; next: number } => {
    if (inline !== undefined) return { value: inline, next: i };
    const v = argv[i + 1];
    if (v === undefined || v.startsWith("--")) {
      throw new UsageError(`--${spec.name} needs a value${spec.example ? `, ${spec.example}` : ""}.`);
    }
    return { value: v, next: i + 1 };
  };

  const set = (spec: OptSpec, value: string | undefined, label: string) => {
    if (spec.type === "boolean") {
      if (value !== undefined) throw new UsageError(`${label} does not take a value.`);
      opts[spec.name] = true;
    } else if (spec.type === "list") {
      const prev = opts[spec.name];
      opts[spec.name] = [...(Array.isArray(prev) ? prev : []), value ?? ""];
    } else {
      if (opts[spec.name] !== undefined && opts[spec.name] !== value) {
        throw new UsageError(`${label} was given more than once.`);
      }
      opts[spec.name] = value ?? "";
    }
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      const name = eq >= 0 ? a.slice(2, eq) : a.slice(2);
      const inline = eq >= 0 ? a.slice(eq + 1) : undefined;
      const spec = byName.get(name);
      if (!spec) {
        const hint = closest(name, [...byName.keys()]);
        throw new UsageError(
          `Unknown option --${name} for ${where}.${hint ? ` Did you mean --${hint}?` : ""} Run ${where} --help to see the options.`,
        );
      }
      if (spec.type === "boolean") {
        set(spec, inline, `--${name}`);
      } else {
        const { value, next } = takeValue(spec, inline, i);
        i = next;
        set(spec, value, `--${name}`);
      }
      continue;
    }
    if (a.length > 1 && a.startsWith("-") && !/^-\d/.test(a)) {
      const short = a.slice(1);
      const spec = byShort.get(short);
      if (!spec) throw new UsageError(`Unknown option ${a} for ${where}. Run ${where} --help to see the options.`);
      if (spec.type === "boolean") set(spec, undefined, a);
      else {
        const { value, next } = takeValue(spec, undefined, i);
        i = next;
        set(spec, value, a);
      }
      continue;
    }
    positionals.push(a);
  }
  return { opts, positionals };
}

export function flag(p: Parsed, name: string): boolean {
  return p.opts[name] === true;
}

export function str(p: Parsed, name: string): string | undefined {
  const v = p.opts[name];
  return typeof v === "string" ? v : undefined;
}

export function list(p: Parsed, name: string): string[] {
  const v = p.opts[name];
  return Array.isArray(v) ? v : [];
}

/** At most `max` positionals, else a UsageError. */
export function positionalsAtMost(p: Parsed, max: number, command: string): void {
  if (p.positionals.length > max) {
    const extra = p.positionals.slice(max).join(" ");
    throw new UsageError(
      max === 0
        ? `breakdate ${command} takes no arguments, but got: ${extra}.`
        : `breakdate ${command} takes ${max === 1 ? "one path" : `${max} arguments`}, but also got: ${extra}.`,
    );
  }
}
