import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { adaptersRoot } from "./registry";

export const PresetSchema = z.object({
  id: z.string().regex(/^[a-z0-9_]+$/),
  category: z.string(),
  label_km: z.string().min(1),
  label_en: z.string().min(1),
  intent: z.string().min(1),
  preview: z.object({ anim: z.string(), speed: z.number().positive().optional(), tint: z.string().optional() }),
  model_overrides: z
    .record(z.object({ prompt_suffix: z.string().optional(), camera: z.record(z.unknown()).optional() }))
    .refine((o) => !!o.default?.prompt_suffix, "model_overrides.default.prompt_suffix is required"),
});
export type Preset = z.infer<typeof PresetSchema> & { kind: "camera" | "vfx" };

/** presets/camera*.yaml → camera presets, presets/vfx*.yaml → VFX presets. */
const readPresetFiles = (kind: "camera" | "vfx"): unknown[] => {
  const dir = join(adaptersRoot(), "presets");
  return readdirSync(dir)
    .filter((f) => f.startsWith(kind) && /\.ya?ml$/.test(f))
    .sort()
    .flatMap((f) => {
      const d = parse(readFileSync(join(dir, f), "utf8"));
      if (!Array.isArray(d)) throw new Error(`presets/${f} must be a YAML list`);
      return d;
    });
};

let cache: { camera: Preset[]; vfx: Preset[] } | null = null;

export const loadPresets = (reload = false): { camera: Preset[]; vfx: Preset[] } => {
  if (cache && !reload) return cache;
  const load = (kind: "camera" | "vfx") =>
    readPresetFiles(kind).map((raw) => {
      const r = PresetSchema.safeParse(raw);
      if (!r.success) throw new Error(`preset ${(raw as { id?: string })?.id}: ${r.error.issues.map((x) => `${x.path.join(".")}: ${x.message}`).join("; ")}`);
      return { ...r.data, kind };
    });
  const camera = load("camera");
  const vfx = load("vfx");
  const ids = new Set<string>();
  for (const p of [...camera, ...vfx]) {
    if (ids.has(p.id)) throw new Error(`duplicate preset id ${p.id}`);
    ids.add(p.id);
  }
  cache = { camera, vfx };
  return cache;
};

export const getPreset = (id: string): Preset | undefined => {
  const { camera, vfx } = loadPresets();
  return camera.find((p) => p.id === id) ?? vfx.find((p) => p.id === id);
};

/** The prompt text a preset adds for one model (its override, else the default). */
export const presetSuffix = (presetId: string, modelId: string): string => {
  const p = getPreset(presetId);
  if (!p) throw new Error(`Unknown preset: ${presetId}`);
  return p.model_overrides[modelId]?.prompt_suffix ?? p.model_overrides.default!.prompt_suffix!;
};

/** Prompt with the camera and VFX presets applied for the chosen model. */
export const applyPresets = (prompt: string, modelId: string, presetIds: (string | undefined | null)[]): string => {
  const parts = [prompt.trim().replace(/[.\s]+$/, "")];
  for (const id of presetIds) if (id) parts.push(presetSuffix(id, modelId));
  return parts.join(", ");
};
