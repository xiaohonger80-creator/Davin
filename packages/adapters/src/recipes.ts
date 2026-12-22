import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { AgentNameSchema, validatePlan, type Plan } from "@kvaos/shared";
import { adaptersRoot } from "./registry";
import { route, type Health } from "./router";
import { ModelKind, type ModelEntry, type Preference } from "./types";

/** Master prompt §3: versioned recipes (inputs, questions, DAG template, defaults, QC rules). */
const CountSchema = z.union([z.number().int().min(0), z.enum(["shots", "shots_minus_2", "variants"])]);
const DurSchema = z.union([z.number().positive(), z.enum(["shot", "total"])]);

export const RecipeNodeSchema = z.object({
  id: z.string().regex(/^[a-z0-9_]+$/),
  agent: AgentNameSchema,
  task: z.string().min(2),
  inputs: z.array(z.string()).default([]),
  checkpoint: z.boolean().default(false),
  optional: z.boolean().default(false),
  gen: z.object({ kind: ModelKind, mode: z.string(), durationSec: DurSchema.optional(), count: CountSchema.optional() }).optional(),
});
export type RecipeNode = z.infer<typeof RecipeNodeSchema>;

export const QC_RULES = [
  "hook_3s", "cta", "length", "loudness", "caption_sync", "khmer_text", "safe_margins", "consent", "baked_text", "faces_hands",
  "identity", "flicker", "beat_sync", "music_licence", "evidence", "lipsync", "rights",
] as const;

export const RecipeSchema = z.object({
  id: z.string().regex(/^[a-z0-9_]+$/),
  version: z.number().int().positive(),
  name_km: z.string().min(1),
  name_en: z.string().min(1),
  triggers: z.array(z.string()).default([]),
  inputs: z.array(z.object({ id: z.string(), kind: z.string(), required: z.boolean().default(false), many: z.boolean().optional(), ask_km: z.string(), ask_en: z.string() })).default([]),
  defaults: z.object({
    aspect: z.string(),
    durationSec: z.number().positive(),
    platform: z.string(),
    variants: z.number().int().min(1).default(1),
    shotSec: z.number().positive().default(4),
    preference: z.enum(["fast", "balanced", "best"]).default("balanced"),
  }),
  nodes: z.array(RecipeNodeSchema).min(1),
  qc: z.array(z.enum(QC_RULES)).default([]),
});
export type Recipe = z.infer<typeof RecipeSchema>;

const g = globalThis as unknown as { __kvaosRecipes?: Map<string, Recipe> };

/** Loads and checks every `recipes/*.yaml`: schema, unique node ids, inputs that point at earlier nodes or recipe inputs. */
export const loadRecipes = (reload = false): Map<string, Recipe> => {
  if (g.__kvaosRecipes && !reload) return g.__kvaosRecipes;
  const dir = join(adaptersRoot(), "recipes");
  const map = new Map<string, Recipe>();
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".yaml")).sort()) {
    const r = RecipeSchema.safeParse(parse(readFileSync(join(dir, f), "utf8")));
    if (!r.success) throw new Error(`recipes/${f}: ${r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
    const rec = r.data;
    if (map.has(rec.id)) throw new Error(`recipes/${f}: duplicate recipe id ${rec.id}`);
    const seen = new Set<string>();
    const inputIds = new Set(rec.inputs.map((i) => i.id));
    for (const n of rec.nodes) {
      if (seen.has(n.id)) throw new Error(`recipes/${f}: duplicate node ${n.id}`);
      for (const dep of n.inputs) if (!seen.has(dep) && !inputIds.has(dep)) throw new Error(`recipes/${f}: node ${n.id} needs "${dep}", which is neither an earlier node nor an input`);
      seen.add(n.id);
    }
    map.set(rec.id, rec);
  }
  g.__kvaosRecipes = map;
  return map;
};

export const getRecipe = (id: string) => loadRecipes().get(id);

const norm = (s: string) => s.toLowerCase().normalize("NFC");

/**
 * Picks recipes for a prompt by trigger phrases (Khmer and English). Longer phrases weigh more.
 * Returns every recipe that matched (strongest first); "custom" when none did. Davin still decides.
 */
export const classifyPrompt = (prompt: string): { id: string; score: number; matched: string[] }[] => {
  const p = norm(prompt);
  const out: { id: string; score: number; matched: string[] }[] = [];
  for (const r of loadRecipes().values()) {
    const matched = r.triggers.filter((t) => {
      const k = norm(t);
      // ASCII words must match on word boundaries ("ad" must not match "adjust"); Khmer has no spaces.
      return /^[\x20-\x7e]+$/.test(k) ? new RegExp(`(^|[^a-z0-9])${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`).test(p) : p.includes(k);
    });
    if (matched.length) out.push({ id: r.id, score: matched.reduce((s, m) => s + 1 + m.length / 10, 0), matched });
  }
  out.sort((a, b) => b.score - a.score);
  return out.length ? out : [{ id: "custom", score: 0, matched: [] }];
};

/** Required inputs not given yet, with the question to ask (at most 3, per Davin's rules). */
export const missingInputs = (recipe: Recipe, given: Record<string, unknown>, locale: "km" | "en" = "km") =>
  recipe.inputs
    .filter((i) => i.required && (given[i.id] === undefined || given[i.id] === null || given[i.id] === "" || (Array.isArray(given[i.id]) && !(given[i.id] as unknown[]).length)))
    .slice(0, 3)
    .map((i) => ({ id: i.id, kind: i.kind, question: locale === "km" ? i.ask_km : i.ask_en }));

export type RecipeParams = { durationSec?: number; aspect?: string; platform?: string; variants?: number; shotSec?: number; preference?: Preference; includeOptional?: boolean };
export type NodeEstimate = { nodeId: string; kind?: string; mode?: string; model: string | null; count: number; credits: number; note?: string };

const resolveCount = (c: number | "shots" | "shots_minus_2" | "variants" | undefined, ctx: { shots: number; variants: number }) =>
  c === undefined ? 1 : typeof c === "number" ? c : c === "shots" ? ctx.shots : c === "shots_minus_2" ? Math.max(0, ctx.shots - 2) : ctx.variants;

/** Cost of one node with the model the router would pick now (0 for writing/editing nodes). */
export const estimateRecipeNode = (n: RecipeNode, p: Required<Omit<RecipeParams, "includeOptional">>, models: ModelEntry[], health: Health = {}): NodeEstimate => {
  if (!n.gen) return { nodeId: n.id, model: null, count: 0, credits: 0 };
  const shots = Math.max(1, Math.ceil(p.durationSec / p.shotSec));
  let count = resolveCount(n.gen.count, { shots, variants: p.variants });
  let dur = n.gen.durationSec === "shot" ? p.shotSec : n.gen.durationSec === "total" || n.gen.durationSec === undefined ? p.durationSec : n.gen.durationSec;
  // Longer than any model can do in one go (e.g. lip-syncing a 60 s dub): split into equal segments.
  const longest = Math.max(0, ...models.filter((m) => m.kind === n.gen!.kind && m.modes.includes(n.gen!.mode)).map((m) => m.maxDurationSec ?? Infinity));
  if (longest > 0 && Number.isFinite(longest) && dur > longest && !["image", "upscale", "tts"].includes(n.gen.kind)) {
    const parts = Math.ceil(dur / longest);
    dur = Math.ceil((dur / parts) * 10) / 10;
    count *= parts;
  }
  const { candidates, rejected } = route(models, { kind: n.gen.kind, mode: n.gen.mode, durationSec: ["image", "upscale", "tts"].includes(n.gen.kind) ? undefined : dur, aspect: ["image", "video"].includes(n.gen.kind) && p.aspect !== "source" ? p.aspect : undefined, preference: p.preference }, health);
  const top = candidates[0];
  if (!top) return { nodeId: n.id, kind: n.gen.kind, mode: n.gen.mode, model: null, count, credits: 0, note: `no model for ${n.gen.kind}/${n.gen.mode}${rejected.length ? ` (${rejected.map((r) => `${r.id}: ${r.reason}`).join("; ")})` : ""}` };
  const unit = top.model.pricing.unit;
  // TTS is priced per character: about 14 Khmer characters per spoken second.
  const each = unit === "char" ? Math.ceil(top.model.pricing.credits * p.durationSec * 14) : top.credits;
  return { nodeId: n.id, kind: n.gen.kind, mode: n.gen.mode, model: top.model.id, count, credits: unit === "char" ? each : each * count };
};

/**
 * Builds a Davin plan from one or more recipes. Several recipes are merged under one timeline:
 * node ids are prefixed with the recipe id, each recipe's own QC node is dropped, and one final
 * edit + one QC node join them (master prompt §3 "Recipes are composable").
 */
export const planFromRecipes = (
  ids: string[],
  params: RecipeParams & { sections?: Record<string, number> },
  models: ModelEntry[],
  health: Health = {},
): { plan: Plan; estimates: NodeEstimate[]; qc: string[] } => {
  if (!ids.length) throw new Error("No recipe");
  const recipes = ids.map((id) => {
    const r = getRecipe(id);
    if (!r) throw new Error(`Unknown recipe ${id}`);
    return r;
  });
  const first = recipes[0]!;
  const base = {
    durationSec: params.durationSec ?? first.defaults.durationSec,
    aspect: params.aspect ?? first.defaults.aspect,
    platform: params.platform ?? first.defaults.platform,
    variants: params.variants ?? first.defaults.variants,
    shotSec: params.shotSec ?? first.defaults.shotSec,
    preference: params.preference ?? first.defaults.preference,
  };
  const merged = recipes.length > 1;
  const nodes: Plan["nodes"] = [];
  const estimates: NodeEstimate[] = [];
  const terminals: string[] = [];
  const notes: string[] = [];
  for (const r of recipes) {
    const dur = params.sections?.[r.id] ?? (merged ? Math.round(base.durationSec / recipes.length) : base.durationSec);
    const p = { ...base, durationSec: dur, shotSec: params.shotSec ?? r.defaults.shotSec };
    const keep = r.nodes.filter((n) => (params.includeOptional || !n.optional) && !(merged && n.agent === "qc_reviewer" && n.id === "qc"));
    const keepIds = new Set(keep.map((n) => n.id));
    const pid = (id: string) => (merged ? `${r.id}.${id}` : id);
    for (const n of keep) {
      const est = estimateRecipeNode(n, p, models, health);
      if (est.note) notes.push(`${pid(n.id)}: ${est.note}`);
      estimates.push({ ...est, nodeId: pid(n.id) });
      nodes.push({
        id: pid(n.id),
        agent: n.agent,
        task: n.task.replaceAll("{variants}", String(base.variants)).replaceAll("{durationSec}", String(dur)),
        // Recipe inputs (footage, photo…) are user assets, not nodes: kept as names so Davin fills in asset ids.
        inputs: n.inputs.map((i) => (keepIds.has(i) ? pid(i) : i)),
        requires: n.gen ? { kind: n.gen.kind, mode: n.gen.mode, durationSec: n.gen.durationSec === "shot" ? p.shotSec : dur, aspect: base.aspect, quality: base.preference === "fast" ? "draft" : base.preference } : {},
        checkpoint: n.checkpoint,
        estimateCredits: est.credits,
      });
    }
    // The section's last non-QC node is what the final edit joins.
    const last = [...keep].reverse().find((n) => n.agent !== "qc_reviewer");
    if (last) terminals.push(pid(last.id));
  }
  if (merged) {
    nodes.push({ id: "final_edit", agent: "editor", task: `Join ${recipes.map((r) => r.name_en).join(" + ")} on one timeline; one music bed, one caption style`, inputs: terminals, requires: {}, checkpoint: false, estimateCredits: 0 });
    nodes.push({ id: "qc", agent: "qc_reviewer", task: "QC the whole video", inputs: ["final_edit"], requires: {}, checkpoint: true, estimateCredits: 0 });
  }
  const total = estimates.reduce((s, e) => s + e.credits, 0);
  const deliverables = Array.from({ length: Math.max(1, base.variants) }, () => ({ aspect: base.aspect === "source" ? "16:9" : base.aspect, durationSec: base.durationSec, platform: base.platform }));
  const v = validatePlan({
    recipe: ids,
    summary_km: `${recipes.map((r) => r.name_km).join(" + ")} · ${base.durationSec} វិនាទី · ${base.aspect}${base.variants > 1 ? ` · ${base.variants} ជម្រើស` : ""}`,
    summary_en: `${recipes.map((r) => r.name_en).join(" + ")} · ${base.durationSec} s · ${base.aspect}${base.variants > 1 ? ` · ${base.variants} variants` : ""}`,
    deliverables,
    nodes,
    totalEstimateCredits: total,
    assumptions: [`Preference: ${base.preference}`, `About ${Math.ceil(base.durationSec / base.shotSec)} shots of ${base.shotSec} s`, ...notes],
  });
  if (!v.ok) throw new Error(`Recipe plan is not valid: ${v.errors.join("; ")}`);
  return { plan: v.plan, estimates, qc: qcRulesFor(ids) };
};

/** QC rules for a plan's recipes (deduplicated). */
export const qcRulesFor = (ids: string[]) => [...new Set(ids.flatMap((id) => getRecipe(id)?.qc ?? []))];
