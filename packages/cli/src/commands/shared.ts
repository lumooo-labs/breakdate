import * as path from "node:path";
import { colorEnabled, makeColors, type Colors } from "../color.js";
import type { Ctx } from "../context.js";
import { flag, str, type OptSpec, type Parsed } from "../args.js";
import { localIsoDate, parseIsoDate } from "../util.js";

export const TODAY_OPT: OptSpec = { name: "today", type: "string", example: "like --today 2026-12-22" };

/** --today, else BREAKDATE_TODAY from the environment (handy in tests and CI), else the local date. */
export function todayFrom(p: Parsed, ctx: Ctx): string {
  const t = str(p, "today");
  if (t !== undefined) return parseIsoDate(t, "--today");
  const env = ctx.env.BREAKDATE_TODAY;
  if (env !== undefined && env.trim() !== "") return parseIsoDate(env, "BREAKDATE_TODAY");
  return localIsoDate(ctx.now());
}

export function colorsFor(p: Parsed, ctx: Ctx, stream: "stdout" | "stderr" = "stdout"): Colors {
  return makeColors(colorEnabled({ noColor: flag(p, "no-color"), env: ctx.env, isTTY: ctx[stream].isTTY }));
}

export function resolveTarget(ctx: Ctx, p: Parsed): string {
  return path.resolve(ctx.cwd, p.positionals[0] ?? ".");
}

/** Root as typed relative to the working directory, for display: "." or "packages/app". */
export function rootLabel(ctx: Ctx, rootDir: string): string {
  const rel = path.relative(ctx.cwd, rootDir);
  return rel ? rel.split(path.sep).join("/") : ".";
}
