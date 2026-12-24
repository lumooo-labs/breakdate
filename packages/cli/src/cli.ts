// Entry point for the `breakdate` binary. The shebang is added by tsup.
import { nodeCtx } from "./context.js";
import { run } from "./main.js";

// Quietly stop when the reader goes away, as in `breakdate check | head`.
process.stdout.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code === "EPIPE") process.exit(process.exitCode ?? 0);
  throw err;
});

run(nodeCtx()).then(
  (code) => {
    process.exitCode = code;
  },
  (err: unknown) => {
    process.stderr.write(`breakdate: ${(err as Error)?.message ?? String(err)}\n`);
    process.exitCode = 2;
  },
);
