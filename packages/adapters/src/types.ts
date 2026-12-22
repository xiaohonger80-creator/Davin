import { z } from "zod";

/** Section 5 `ModelEntry`, loaded from `registry/*.yaml` (data, not code) plus DB overrides. */
export const ModelKind = z.enum(["image", "video", "tts", "music", "sfx", "lipsync", "avatar", "upscale", "llm", "asr", "audio"]);
export type ModelKind = z.infer<typeof ModelKind>;

export const ModelStatus = z.enum(["up", "degraded", "down"]);
export type ModelStatus = z.infer<typeof ModelStatus>;

export const ModelEntrySchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9.\-]*$/),
  name: z.string(),
  provider: z.string(),
  kind: ModelKind,
  /** "t2i","i2i","ref-id","t2v","i2v","flf2v","v2v","edit","upscale","tts","asr" */
  modes: z.array(z.string()).min(1),
  maxDurationSec: z.number().positive().optional(),
  aspects: z.array(z.string()).min(1),
  resolutions: z.array(z.string()).default([]),
  supports: z
    .object({ cameraControl: z.boolean().optional(), characterRef: z.boolean().optional(), audio: z.boolean().optional(), khmerText: z.boolean().optional() })
    .default({}),
  /** Platform credits per unit (1 credit ≈ US$0.01). Free Hugging Face Spaces cost the provider nothing; credits here are the platform's own units. */
  pricing: z.object({ unit: z.enum(["sec", "image", "char", "min", "call"]), credits: z.number().min(0) }),
  /** Per-style scores 0–10: realism, anime, motion, faces, text, … */
  quality: z.record(z.number().min(0).max(10)),
  latencyP50Sec: z.number().positive(),
  status: ModelStatus.default("up"),
  /** Which adapter implementation runs it (see `adapters.ts`). */
  adapter: z.string(),
  /** Adapter settings, e.g. the Hugging Face Space and endpoint. */
  config: z.record(z.unknown()).default({}),
  /** Environment variable the adapter needs (the user's own key). Missing → the model is "down" with that reason. */
  requiresEnv: z.string().optional(),
  free: z.boolean().default(false),
  /** Admin fallback order: added to the router score (higher = tried earlier). */
  priority: z.number().min(-50).max(50).default(0),
  notes: z.string().optional(),
});
export type ModelEntry = z.infer<typeof ModelEntrySchema>;

/** One generation request, provider-neutral. Media inputs are absolute file paths or http(s) URLs. */
export type GenRequest = {
  kind: ModelKind;
  mode: string;
  prompt: string;
  negativePrompt?: string;
  aspect?: string;
  durationSec?: number;
  seed?: number;
  /** i2v / i2i / ref-id / upscale input. */
  image?: string;
  /** flf2v last frame. */
  endImage?: string;
  /** Lip-sync / avatar / separation / ASR inputs (file paths or URLs). */
  audio?: string;
  video?: string;
  /** Character/product reference images (ref-id). */
  refImages?: string[];
  cameraPreset?: string;
  /** Model-specific extras (e.g. upscaler model name). */
  extra?: Record<string, unknown>;
};

export type AssetRef = { url: string; kind: "image" | "video" | "audio" | "text"; mime?: string; durationSec?: number; width?: number; height?: number; text?: string; label?: string };

export type JobState = "queued" | "running" | "succeeded" | "failed";

export type JobStatus = {
  state: JobState;
  progress?: number;
  /** Queue position at the provider, when known. */
  queuePosition?: number;
  outputs?: AssetRef[];
  error?: string;
  /** Error class: "quota" (provider limit), "safety", "input", "provider", "timeout", "lost". */
  errorKind?: "quota" | "safety" | "input" | "provider" | "timeout" | "lost";
  /** Exact cost in credits of what was produced (captured on success). */
  costCredits?: number;
  seed?: number;
};

/** Section 10 tool adapter contract. */
export interface ToolAdapter {
  id: string;
  capabilities: string[];
  estimate(model: ModelEntry, req: GenRequest): Promise<{ credits: number; etaSec: number }>;
  /** Same idempotency key → same job (never a second provider call). */
  submit(model: ModelEntry, req: GenRequest, idempotencyKey: string): Promise<{ jobId: string }>;
  status(jobId: string): Promise<JobStatus>;
  cancel?(jobId: string): Promise<void>;
}

export type Preference = "fast" | "balanced" | "best";
