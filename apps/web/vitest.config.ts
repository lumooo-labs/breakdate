import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@\/(.*)$/, replacement: `${root}$1` },
      // Next.js resolves "server-only" itself. Under Vitest it is a no-op.
      { find: /^server-only$/, replacement: `${root}test/helpers/server-only.ts` },
    ],
  },
  test: {
    environment: "node",
    include: ["**/*.test.ts", "**/*.test.tsx"],
    exclude: ["node_modules/**", ".next/**", ".data/**", "drizzle/**"],
    setupFiles: ["./test/helpers/setup.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
