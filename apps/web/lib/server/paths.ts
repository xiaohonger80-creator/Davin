import "server-only";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/** Repo root = the folder that contains packages/engine (works from any cwd). */
const findRepoRoot = (): string => {
  if (process.env.KVAOS_REPO_ROOT) return resolve(/*turbopackIgnore: true*/ process.env.KVAOS_REPO_ROOT);
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(/*turbopackIgnore: true*/ dir, "packages", "engine"))) return dir;
    dir = dirname(dir);
  }
  return process.cwd();
};

export const REPO_ROOT = findRepoRoot();
// The agent package reads its prompt files relative to the repo root.
process.env.KVAOS_REPO_ROOT ??= REPO_ROOT;
export const STORAGE_DIR = resolve(/*turbopackIgnore: true*/ process.env.KVAOS_STORAGE_DIR ?? join(/*turbopackIgnore: true*/ REPO_ROOT, "storage"));
// The db package and the worker read this variable; set it once for the whole process.
process.env.KVAOS_STORAGE_DIR = STORAGE_DIR;

export const projectDir = (projectId: string) => join(/*turbopackIgnore: true*/ STORAGE_DIR, "projects", safeSegment(projectId));
export const projectAssetsDir = (projectId: string) => join(/*turbopackIgnore: true*/ projectDir(projectId), "assets");
export const projectRendersDir = (projectId: string) => join(/*turbopackIgnore: true*/ projectDir(projectId), "renders");
export const projectJobsDir = (projectId: string) => join(/*turbopackIgnore: true*/ projectDir(projectId), "jobs");
export const WORKER_CLI = join(/*turbopackIgnore: true*/ REPO_ROOT, "apps", "worker", "src", "cli.ts");

export function safeSegment(s: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(s)) throw new Error("Invalid id");
  return s;
}

/** Resolve a relative path inside base, refusing anything that escapes it. */
export const insideDir = (base: string, rel: string): string | null => {
  const full = resolve(/*turbopackIgnore: true*/ base, rel);
  const root = resolve(/*turbopackIgnore: true*/ base);
  return full === root || full.startsWith(root + (process.platform === "win32" ? "\\" : "/")) ? full : null;
};
