// Vitest config for the repo-level checks: docs, README dataset table, licences and workflows.
// Run from the repository root: npx vitest run --config .github/scripts/vitest.config.mjs
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  root: fileURLToPath(new URL("../..", import.meta.url)),
  test: {
    include: [".github/scripts/**/*.test.mjs"],
    environment: "node",
  },
});
