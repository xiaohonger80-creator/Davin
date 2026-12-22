import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/**/*.test.ts", "apps/**/*.test.ts"],
    exclude: ["**/node_modules/**", "**/golden.test.ts", "**/chunked.test.ts"],
    // Each test file starts its own in-memory Postgres (PGlite) and runs all migrations; with many files
    // in parallel that setup can take longer than the 10 s default on a busy machine.
    hookTimeout: 60_000,
    testTimeout: 30_000,
  },
});
