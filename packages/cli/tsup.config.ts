import { defineConfig } from "tsup";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };

// One self-contained file: core and data are bundled in, so `npx breakdate` installs one small package.
export default defineConfig({
  entry: { cli: "src/cli.ts" },
  format: ["esm"],
  platform: "node",
  target: "node20",
  clean: true,
  banner: { js: "#!/usr/bin/env node" },
  noExternal: [/^@breakdate\//],
  define: { __BREAKDATE_VERSION__: JSON.stringify(pkg.version) },
  esbuildOptions(o) {
    o.alias = {
      "@breakdate/core": fileURLToPath(new URL("../core/src/index.ts", import.meta.url)),
      "@breakdate/data": fileURLToPath(new URL("../data/src/index.ts", import.meta.url)),
    };
  },
});
