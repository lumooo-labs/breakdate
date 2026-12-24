import { defineConfig } from "vitest/config";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };

export default defineConfig({
  define: { __BREAKDATE_VERSION__: JSON.stringify(pkg.version) },
  resolve: {
    alias: {
      "@breakdate/core": fileURLToPath(new URL("../core/src/index.ts", import.meta.url)),
      "@breakdate/data": fileURLToPath(new URL("../data/src/index.ts", import.meta.url)),
    },
  },
});
