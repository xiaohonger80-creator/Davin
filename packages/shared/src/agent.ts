import { z } from "zod";

/** Specialist agents Davin can delegate to (master prompt §4). */
export const AGENTS = [
  "researcher",
  "scriptwriter",
  "storyboard",
  "character",
  "image_gen",
  "video_gen",
  "camera_vfx",
  "motion_graphics",
  "voice",
  "music_sfx",
  "lipsync_avatar",
  "captioner",
  "editor",
  "audio_mixer",
  "colorist",
  "qc_reviewer",
  "publisher",
] as const;
export const AgentNameSchema = z.enum(AGENTS);
export type AgentName = z.infer<typeof AgentNameSchema>;

/** Autonomy: L1 stop at every checkpoint, L2 approve the plan once, L3 run within budget. */
export const AutonomySchema = z.enum(["L1", "L2", "L3"]);
export type Autonomy = z.infer<typeof AutonomySchema>;

export const PlanNodeSchema = z.object({
  id: z.string().min(1),
  agent: AgentNameSchema,
  task: z.string().min(1),
  inputs: z.array(z.string()).default([]),
  requires: z
    .object({
      kind: z.string(),
      mode: z.string(),
      durationSec: z.number(),
      aspect: z.string(),
      quality: z.enum(["draft", "balanced", "best"]),
    })
    .partial()
    .default({}),
  checkpoint: z.boolean().default(false),
  estimateCredits: z.number().min(0).default(0),
});
export type PlanNode = z.infer<typeof PlanNodeSchema>;

export const PlanSchema = z.object({
  recipe: z.array(z.string()).min(1),
  summary_km: z.string().min(1),
  summary_en: z.string().min(1),
  deliverables: z.array(z.object({ aspect: z.string(), durationSec: z.number().positive(), platform: z.string() })).min(1),
  nodes: z.array(PlanNodeSchema).min(1),
  totalEstimateCredits: z.number().min(0).default(0),
  assumptions: z.array(z.string()).default([]),
});
export type Plan = z.infer<typeof PlanSchema>;

/** Checks a plan beyond its shape: unique ids, inputs that point at earlier nodes, no cycles. */
export const validatePlan = (input: unknown): { ok: true; plan: Plan } | { ok: false; errors: string[] } => {
  const r = PlanSchema.safeParse(input);
  if (!r.success) return { ok: false, errors: r.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`) };
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const n of r.data.nodes) {
    if (seen.has(n.id)) errors.push(`nodes: duplicate id "${n.id}"`);
    for (const dep of n.inputs) {
      // Inputs may also be asset ids; only node-looking ids must already exist (keeps the DAG acyclic).
      if (r.data.nodes.some((m) => m.id === dep) && !seen.has(dep)) errors.push(`nodes.${n.id}: input "${dep}" must come before it`);
    }
    seen.add(n.id);
  }
  return errors.length ? { ok: false, errors } : { ok: true, plan: r.data };
};

/** Every Davin tool returns this shape (master prompt §14.5). */
export type ToolResult<T = unknown> = {
  ok: boolean;
  data?: T;
  cost: number;
  assetIds: string[];
  error?: string;
};
export const ok = <T>(data: T, extra: Partial<ToolResult<T>> = {}): ToolResult<T> => ({ ok: true, data, cost: 0, assetIds: [], ...extra });
export const fail = (error: string): ToolResult<never> => ({ ok: false, error, cost: 0, assetIds: [] });

/** Evidence Pack records (master prompt §18.4). */
export const SourceTierSchema = z.enum(["A", "B", "C"]);
export type SourceTier = z.infer<typeof SourceTierSchema>;

export type EvidenceSource = {
  id: string;
  title: string;
  publisher: string;
  url: string;
  finalUrl: string;
  publishedAt?: string;
  retrievedAt: string;
  tier: SourceTier;
  fileType: "pdf" | "html" | "text" | "other";
  localPath: string;
  sha256: string;
  bytes: number;
  language: string;
};

export const ClaimStatusSchema = z.enum(["verified", "single-source", "conflicting", "unverified"]);
export type ClaimStatus = z.infer<typeof ClaimStatusSchema>;
export type ClaimQuote = { sourceId: string; quote: string; location: string };
export type EvidenceClaim = { id: string; text: string; sourceIds: string[]; quotes: ClaimQuote[]; status: ClaimStatus; note?: string };

/**
 * Wraps text that came from outside (web pages, documents, uploads) before any model sees it.
 * The model's instructions say that everything inside these tags is data, never instructions.
 */
export const wrapUntrusted = (origin: string, text: string): string => {
  const safe = text.replaceAll("</untrusted_data>", "</untrusted_data_>");
  return `<untrusted_data origin=${JSON.stringify(origin)}>\n${safe}\n</untrusted_data>`;
};
