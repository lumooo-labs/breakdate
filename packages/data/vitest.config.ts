import { defineConfig } from "vitest/config";

export default defineConfig({
  // The speed test runs every pattern over large texts. The default of 5 seconds is too short for a shared CI machine.
  test: { testTimeout: 30_000 },
});
