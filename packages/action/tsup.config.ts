import { defineConfig } from "tsup";
import { fileURLToPath } from "node:url";
import { writeLicenses } from "./scripts/licenses.mjs";

// GitHub runs dist/index.js directly, so everything is bundled into one file.
// Some bundled dependencies (undici, tunnel) are CommonJS and call require() for Node built-ins,
// so the banner gives the ES module a real require.
export default defineConfig({
  entry: { index: "src/index.ts" },
  format: ["esm"],
  platform: "node",
  target: "node24",
  clean: true,
  noExternal: [/.*/],
  metafile: true,
  banner: {
    js: 'import { createRequire as __breakdateCreateRequire } from "node:module"; const require = __breakdateCreateRequire(import.meta.url);',
  },
  esbuildOptions(o) {
    o.alias = {
      "@breakdate/core": fileURLToPath(new URL("../core/src/index.ts", import.meta.url)),
      "@breakdate/data": fileURLToPath(new URL("../data/src/index.ts", import.meta.url)),
    };
    o.legalComments = "none";
  },
  async onSuccess() {
    await writeLicenses(fileURLToPath(new URL(".", import.meta.url)));
  },
});
