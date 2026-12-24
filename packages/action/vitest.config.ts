import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: {
    alias: {
      "@breakdate/core": fileURLToPath(new URL("../core/src/index.ts", import.meta.url)),
      "@breakdate/data": fileURLToPath(new URL("../data/src/index.ts", import.meta.url)),
    },
  },
});
