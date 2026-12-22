import { existsSync } from "node:fs";
import { join } from "node:path";
import { defineConfig } from "vitest/config";

// Windows: vitest resolves the repo to its real path, which can be longer than 260 characters; esbuild.exe cannot
// be started from there. Use the same binary through the working directory's path (e.g. a short subst drive).
const esbuild = join(process.cwd(), "node_modules/@remotion/bundler/node_modules/@esbuild/win32-x64/esbuild.exe");

/** Slow tests that render real frames/videos with headless Chrome. */
export default defineConfig({
  test: {
    include: ["apps/worker/src/golden.test.ts", "apps/worker/src/chunked.test.ts"],
    fileParallelism: false,
    testTimeout: 600_000,
    env: process.platform === "win32" && existsSync(esbuild) ? { ESBUILD_BINARY_PATH: esbuild } : {},
  },
});
