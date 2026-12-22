import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { ModelEntrySchema, ModelStatus, type ModelEntry } from "./types";

/**
 * Finds `packages/adapters` (registry + presets YAML) from the current folder upward, so it works from the repo
 * root (CLI, tests) and from `apps/web` (Next.js). `KVAOS_ADAPTERS_DIR` overrides it.
 */
export const adaptersRoot = (): string => {
  if (process.env.KVAOS_ADAPTERS_DIR) return resolve(process.env.KVAOS_ADAPTERS_DIR);
  let dir = process.cwd();
  for (let i = 0; i < 8; i++) {
    const p = join(dir, "packages", "adapters");
    if (existsSync(join(p, "registry"))) return p;
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  throw new Error("packages/adapters not found (set KVAOS_ADAPTERS_DIR)");
};

export const readYamlDir = (sub: string): unknown[] => {
  const dir = join(adaptersRoot(), sub);
  return readdirSync(dir)
    .filter((f) => f.endsWith(".yaml") || f.endsWith(".yml"))
    .sort()
    .flatMap((f) => {
      const data = parse(readFileSync(join(dir, f), "utf8"));
      if (!Array.isArray(data)) throw new Error(`${sub}/${f} must be a YAML list`);
      return data;
    });
};

let cache: ModelEntry[] | null = null;

/** All registry entries, validated. Cached; `reload` re-reads the YAML. */
export const loadRegistry = (reload = false): ModelEntry[] => {
  if (cache && !reload) return cache;
  const raw = readYamlDir("registry");
  const models = raw.map((m, i) => {
    const r = ModelEntrySchema.safeParse(m);
    if (!r.success) throw new Error(`registry entry ${i} (${(m as { id?: string })?.id}): ${r.error.issues.map((x) => `${x.path.join(".")}: ${x.message}`).join("; ")}`);
    return r.data;
  });
  const ids = new Set<string>();
  for (const m of models) {
    if (ids.has(m.id)) throw new Error(`duplicate model id ${m.id}`);
    ids.add(m.id);
  }
  cache = models;
  return models;
};

/** Admin override: any subset of fields, merged over the YAML entry (stored in `model_overrides`). */
export const ModelOverrideSchema = z
  .object({
    status: ModelStatus.optional(),
    pricing: z.object({ unit: z.enum(["sec", "image", "char", "min", "call"]), credits: z.number().min(0) }).optional(),
    quality: z.record(z.number().min(0).max(10)).optional(),
    latencyP50Sec: z.number().positive().optional(),
    maxDurationSec: z.number().positive().optional(),
    config: z.record(z.unknown()).optional(),
    notes: z.string().optional(),
    priority: z.number().min(-50).max(50).optional(),
  })
  .strict();
export type ModelOverride = z.infer<typeof ModelOverrideSchema>;

export const applyOverrides = (models: ModelEntry[], overrides: Record<string, ModelOverride>): ModelEntry[] =>
  models.map((m) => {
    const o = overrides[m.id];
    if (!o) return m;
    return { ...m, ...o, config: { ...m.config, ...(o.config ?? {}) }, quality: o.quality ? { ...m.quality, ...o.quality } : m.quality } as ModelEntry;
  });

/** A model whose key is missing is "down" with a reason the UI can show. */
export const missingEnv = (m: ModelEntry, env: Record<string, string | undefined> = process.env): string | null =>
  m.requiresEnv && !env[m.requiresEnv] ? `needs ${m.requiresEnv} in .env` : null;
