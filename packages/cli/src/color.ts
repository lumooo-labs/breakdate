import pc from "picocolors";

export type Colors = ReturnType<typeof pc.createColors>;

/**
 * Colour is on only for a terminal. Off with --no-color, NO_COLOR (any non-empty value, see no-color.org)
 * or TERM=dumb. FORCE_COLOR (not "0" or "false") turns it on for pipes, unless --no-color or NO_COLOR is set.
 */
export function colorEnabled(opts: { noColor?: boolean; env: Record<string, string | undefined>; isTTY?: boolean }): boolean {
  if (opts.noColor) return false;
  const env = opts.env;
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== "") return false;
  const force = env.FORCE_COLOR;
  if (force !== undefined && force !== "" && force !== "0" && force.toLowerCase() !== "false") return true;
  if (env.TERM === "dumb") return false;
  return !!opts.isTTY;
}

export function makeColors(enabled: boolean): Colors {
  return pc.createColors(enabled);
}
