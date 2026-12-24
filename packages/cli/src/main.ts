// Command dispatch. Returns the exit code: 0 ok, 1 --fail-within matched, 2 usage or runtime error.
import * as fs from "node:fs";
import * as path from "node:path";
import { DATA_AS_OF } from "@breakdate/data";
import { UsageError } from "./config.js";
import type { Ctx } from "./context.js";
import { badgeCommand } from "./commands/badge.js";
import { calendarCommand } from "./commands/calendar.js";
import { checkCommand } from "./commands/check.js";
import { fixCommand } from "./commands/fix.js";
import { rescueCommand } from "./commands/rescue.js";
import { COMMAND_HELP, MAIN_HELP } from "./help.js";
import { closest, formatDate } from "./util.js";
import { VERSION } from "./version.js";

const COMMANDS: Record<string, (ctx: Ctx, argv: string[]) => Promise<number>> = {
  check: checkCommand,
  fix: fixCommand,
  rescue: rescueCommand,
  calendar: calendarCommand,
  badge: badgeCommand,
};

export function versionLine(): string {
  return `breakdate ${VERSION} (data as of ${formatDate(DATA_AS_OF)})`;
}

function wantsHelp(argv: string[]): boolean {
  const end = argv.indexOf("--");
  const scope = end >= 0 ? argv.slice(0, end) : argv;
  return scope.includes("--help") || scope.includes("-h");
}

export async function run(ctx: Ctx): Promise<number> {
  const argv = ctx.argv;
  const first = argv[0];
  try {
    if (first === undefined) {
      ctx.stdout.write(MAIN_HELP);
      return 0;
    }
    if (first === "--version" || first === "-v" || first === "-V" || first === "version") {
      ctx.stdout.write(versionLine() + "\n");
      return 0;
    }
    if (first === "--help" || first === "-h") {
      ctx.stdout.write(MAIN_HELP);
      return 0;
    }
    if (first === "help") {
      const topic = argv[1];
      if (!topic) ctx.stdout.write(MAIN_HELP);
      else if (COMMAND_HELP[topic]) ctx.stdout.write(COMMAND_HELP[topic]!);
      else throw new UsageError(`No help for "${topic}". Commands: ${Object.keys(COMMANDS).join(", ")}.`);
      return 0;
    }
    const cmd = COMMANDS[first];
    if (!cmd) {
      if (first.startsWith("-")) {
        throw new UsageError(`Put options after a command, like breakdate check ${first}. Run breakdate --help.`);
      }
      const hint = closest(first, Object.keys(COMMANDS));
      const isPath = fs.existsSync(path.resolve(ctx.cwd, first));
      throw new UsageError(
        `Unknown command "${first}".` +
          (hint ? ` Did you mean breakdate ${hint}?` : isPath ? ` To scan it, run breakdate check ${first}.` : "") +
          ` Run breakdate --help to see the commands.`,
      );
    }
    const rest = argv.slice(1);
    if (wantsHelp(rest)) {
      ctx.stdout.write(COMMAND_HELP[first]!);
      return 0;
    }
    return await cmd(ctx, rest);
  } catch (err) {
    if (err instanceof UsageError) {
      ctx.stderr.write(`breakdate: ${err.message}\n`);
      return 2;
    }
    const e = err as Error;
    ctx.stderr.write(`breakdate: something went wrong: ${e?.message ?? String(err)}\n`);
    if (ctx.env.BREAKDATE_DEBUG && e?.stack) ctx.stderr.write(e.stack + "\n");
    ctx.stderr.write(`If this keeps happening, please open an issue with the command you ran: https://github.com/lumooo-labs/breakdate/issues\n`);
    return 2;
  }
}
