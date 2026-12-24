import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: { alias: { "@breakdate/data": fileURLToPath(new URL("../data/src/index.ts", import.meta.url)) } },
  // The speed tests scan files of 1 MB. The default of 5 seconds is too short for a shared CI machine.
  test: { testTimeout: 30_000 },
});
