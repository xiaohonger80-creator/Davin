import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { creditsFor, etaFor } from "./router";
import type { AssetRef, GenRequest, JobStatus, ModelEntry, ToolAdapter } from "./types";

/**
 * Hugging Face Spaces through their official Gradio API (`@gradio/client`). No key needed; the user's own
 * `HF_TOKEN` (free account) raises the ZeroGPU daily quota and is sent when set. Nothing is installed locally.
 *
 * Gradio has no durable job id we can poll after a restart, so jobs live in this process. `status` of a job this
 * process does not know returns `failed / lost` (the caller then releases the hold: free Spaces never charge twice).
 */

type Run = JobStatus & { model: ModelEntry; startedAt: number; cancel?: () => void };
type HfState = { runs: Map<string, Run>; byKey: Map<string, string> };
const g = globalThis as unknown as { __kvaosHf?: HfState };
const state: HfState = (g.__kvaosHf ??= { runs: new Map(), byKey: new Map() });

/** Pixel size for an aspect, long edge `long`, both sides a multiple of `mult`. */
export const dims = (aspect: string | undefined, long: number, mult = 16): { width: number; height: number } => {
  const [a, b] = (aspect && /^\d+:\d+$/.test(aspect) ? aspect : "16:9").split(":").map(Number) as [number, number];
  const r = a / b;
  const w = r >= 1 ? long : long * r;
  const h = r >= 1 ? long / r : long;
  const snap = (v: number) => Math.max(mult, Math.round(v / mult) * mult);
  return { width: snap(w), height: snap(h) };
};

export const classifyError = (msg: string): NonNullable<JobStatus["errorKind"]> =>
  /zerogpu|quota|exceeded your|rate limit|too many requests/i.test(msg)
    ? "quota"
    : /nsfw|safety|unsafe|not allowed|content policy|blocked/i.test(msg)
      ? "safety"
      : /timed? ?out|timeout/i.test(msg)
        ? "timeout"
        : /invalid|must be|required|not supported|unsupported/i.test(msg)
          ? "input"
          : "provider";

type Handle = (v: Blob | string) => unknown;

const fileArg = async (src: string, handle: Handle) => {
  if (/^https?:\/\//.test(src)) return handle(src);
  const buf = await readFile(src);
  const ext = src.split(".").pop()?.toLowerCase();
  const MIME: Record<string, string> = { png: "image/png", webp: "image/webp", jpg: "image/jpeg", jpeg: "image/jpeg", mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime", wav: "audio/wav", mp3: "audio/mpeg", m4a: "audio/mp4", ogg: "audio/ogg", flac: "audio/flac" };
  const mime = MIME[ext ?? ""] ?? "application/octet-stream";
  return handle(new Blob([new Uint8Array(buf)], { type: mime }));
};

const seedArgs = (seed?: number) => (seed === undefined ? { randomize_seed: true } : { randomize_seed: false });

/** Endpoint and arguments for each Space ("recipe" in the registry config). */
export const buildCall = async (m: ModelEntry, r: GenRequest, handle: Handle): Promise<{ endpoint: string; args: Record<string, unknown> }> => {
  const c = m.config as Record<string, unknown>;
  const seed = r.seed ?? 0;
  const dur = Math.min(r.durationSec ?? 3, m.maxDurationSec ?? 5);
  const need = (v: string | undefined, what: string) => {
    if (!v) throw Object.assign(new Error(`${m.id} needs ${what}`), { errorKind: "input" });
    return v;
  };
  switch (c.recipe) {
    case "flux": {
      const { width, height } = dims(r.aspect, 1024, 16);
      const args: Record<string, unknown> = { prompt: r.prompt, seed, ...seedArgs(r.seed), width, height, num_inference_steps: c.steps ?? 4 };
      if (c.guidance !== undefined) args.guidance_scale = c.guidance;
      return { endpoint: String(c.endpoint ?? "/infer"), args };
    }
    case "kontext":
      return {
        endpoint: String(c.endpoint ?? "/infer"),
        args: { input_image: await fileArg(need(r.image ?? r.refImages?.[0], "an input or reference image"), handle), prompt: r.prompt, seed, ...seedArgs(r.seed), guidance_scale: c.guidance ?? 2.5, steps: c.steps ?? 24 },
      };
    case "ltx": {
      const { width, height } = r.aspect === "1:1" ? { width: 512, height: 512 } : dims(r.aspect, 768, 32);
      const i2v = r.mode === "i2v";
      return {
        endpoint: i2v ? "/image_to_video" : "/text_to_video",
        args: {
          prompt: r.prompt,
          ...(r.negativePrompt ? { negative_prompt: r.negativePrompt } : {}),
          input_image_filepath: i2v ? await fileArg(need(r.image, "a start image"), handle) : null,
          input_video_filepath: null,
          height_ui: height,
          width_ui: width,
          mode: i2v ? "image-to-video" : "text-to-video",
          duration_ui: dur,
          seed_ui: Math.round(seed),
          ...seedArgs(r.seed),
          improve_texture_flag: true,
        },
      };
    }
    case "wan22":
      return {
        endpoint: String(c.endpoint ?? "/generate_video"),
        args: { input_image: await fileArg(need(r.image, "a start image"), handle), prompt: r.prompt, duration_seconds: dur, seed, ...seedArgs(r.seed) },
      };
    case "wan21": {
      const vertical = r.aspect === "9:16" || r.aspect === "4:5";
      return {
        endpoint: String(c.endpoint ?? "/generate_video"),
        args: { input_image: await fileArg(need(r.image, "a start image"), handle), prompt: r.prompt, height: vertical ? 896 : 512, width: vertical ? 512 : 896, duration_seconds: dur, steps: 4, seed, ...seedArgs(r.seed) },
      };
    }
    case "flf2v":
      return {
        endpoint: String(c.endpoint ?? "/generate_video"),
        args: {
          start_image_pil: await fileArg(need(r.image, "a first frame"), handle),
          end_image_pil: await fileArg(need(r.endImage, "a last frame"), handle),
          prompt: r.prompt,
          duration_seconds: dur,
          steps: 8,
          seed,
          ...seedArgs(r.seed),
        },
      };
    case "upscale":
      return { endpoint: String(c.endpoint ?? "/upscale_image"), args: { image: await fileArg(need(r.image, "an image"), handle), model_selection: (r.extra?.model as string) ?? c.model } };
    case "musicgen":
      return { endpoint: String(c.endpoint ?? "/predict_batched"), args: { texts: r.prompt, melodies: null } };
    case "ace-step":
      return {
        endpoint: String(c.endpoint ?? "/__call__"),
        args: { audio_duration: Math.min(r.durationSec ?? 30, m.maxDurationSec ?? 240), prompt: r.prompt, lyrics: (r.extra?.lyrics as string) ?? "[instrumental]", infer_step: 27, manual_seeds: r.seed !== undefined ? String(r.seed) : null },
      };
    case "stable-audio":
      return { endpoint: String(c.endpoint ?? "/predict"), args: { prompt: r.prompt, seconds_total: Math.min(r.durationSec ?? 5, m.maxDurationSec ?? 47), steps: 60, cfg_scale: 7 } };
    case "latentsync":
      return {
        endpoint: String(c.endpoint ?? "/generate_lip_sync_video"),
        args: { input_video_path: await fileArg(need(r.video, "a video of the speaker"), handle), input_audio_path: await fileArg(need(r.audio, "the new speech audio"), handle) },
      };
    case "echomimic":
      return {
        endpoint: String(c.endpoint ?? "/generate_video"),
        args: {
          uploaded_img: await fileArg(need(r.image ?? r.refImages?.[0], "a portrait"), handle),
          uploaded_audio: await fileArg(need(r.audio, "the speech audio"), handle),
          width: 512,
          height: 512,
          length: Math.round(Math.min(r.durationSec ?? 10, m.maxDurationSec ?? 30) * 24),
          seed: r.seed ?? 420,
          steps: 30,
          fps: 24,
          device: "cuda",
        },
      };
    case "separate":
      return { endpoint: String(c.endpoint ?? "/sound_separate"), args: { media_file: await fileArg(need(r.audio ?? r.video, "an audio or video file"), handle), stem: ["vocal", "background"] } };
    case "whisper":
      return { endpoint: String(c.endpoint ?? "/predict"), args: { inputs: await fileArg(need(r.audio ?? r.video, "an audio or video file"), handle), task: r.mode === "translate" ? "translate" : "transcribe" } };
    default:
      throw new Error(`${m.id}: unknown recipe ${String(c.recipe)}`);
  }
};

/** First file URL in a Gradio result (image dict, {video}, plain URL, ImageSlider tuple…). Upscaler: the download output. */
export const findUrl = (data: unknown, prefer?: number): string | null => {
  const pick = (v: unknown): string | null => {
    if (!v) return null;
    if (typeof v === "string") return /^https?:\/\//.test(v) ? v : null;
    if (Array.isArray(v)) {
      for (let i = v.length - 1; i >= 0; i--) {
        const u = pick(v[i]);
        if (u) return u;
      }
      return null;
    }
    if (typeof v === "object") {
      const o = v as Record<string, unknown>;
      if (typeof o.url === "string") return o.url;
      return pick(o.video) ?? pick(o.image) ?? null;
    }
    return null;
  };
  if (Array.isArray(data) && prefer !== undefined && data[prefer] !== undefined) {
    const u = pick(data[prefer]);
    if (u) return u;
  }
  return Array.isArray(data) ? (pick(data[0]) ?? pick(data.slice(1))) : pick(data);
};

const outputKind = (m: ModelEntry): AssetRef["kind"] =>
  m.kind === "video" || m.kind === "lipsync" || m.kind === "avatar" ? "video" : ["tts", "music", "sfx", "audio"].includes(m.kind) ? "audio" : m.kind === "asr" ? "text" : "image";

/** Every file URL in a Gradio result, in order (stem separation returns several). */
export const findAllUrls = (data: unknown): string[] => {
  const out: string[] = [];
  const walk = (v: unknown) => {
    if (!v) return;
    if (typeof v === "string") return void (/^https?:\/\//.test(v) && out.push(v));
    if (Array.isArray(v)) return v.forEach(walk);
    if (typeof v === "object") {
      const o = v as Record<string, unknown>;
      if (typeof o.url === "string") return void out.push(o.url);
      walk(o.video);
      walk(o.image);
    }
  };
  walk(data);
  return [...new Set(out)];
};

const runJob = async (jobId: string, m: ModelEntry, r: GenRequest) => {
  const run = state.runs.get(jobId)!;
  const timeoutMs = Math.max(10 * 60_000, m.latencyP50Sec * 12 * 1000);
  const timer = setTimeout(() => {
    if (run.state === "queued" || run.state === "running") {
      Object.assign(run, { state: "failed", error: `No result after ${Math.round(timeoutMs / 60000)} min`, errorKind: "timeout" });
      run.cancel?.();
    }
  }, timeoutMs);
  try {
    const { Client, handle_file } = await import("@gradio/client");
    const token = process.env.HF_TOKEN as `hf_${string}` | undefined;
    // @gradio/client 2.x only streams what is asked for: without "status" a Space error ends the stream silently.
    const client = await Client.connect(String(m.config.space), { events: ["data", "status"], ...(token ? { token } : {}) });
    const { endpoint, args } = await buildCall(m, r, handle_file as Handle);
    const job = client.submit(endpoint, args);
    run.cancel = () => void job.cancel().catch(() => {});
    run.state = "running";
    let data: unknown = null;
    for await (const msg of job) {
      if ((run.state as string) === "failed") break;
      if (msg.type === "status") {
        const s = msg as { stage?: string; position?: number; progress_data?: { index?: number; length?: number }[]; message?: string };
        if (typeof s.position === "number") run.queuePosition = s.position;
        const pd = s.progress_data?.[0];
        if (pd?.length) run.progress = Math.min(0.99, (pd.index ?? 0) / pd.length);
        if (s.stage === "error") throw new Error([(s as { title?: string }).title, s.message].filter(Boolean).join(": ") || "The Space returned an error");
        if (s.stage === "complete" && data) break;
      } else if (msg.type === "data") {
        data = (msg as { data: unknown }).data;
        break;
      }
    }
    if ((run.state as string) === "failed") return;
    const recipe = (m.config as { recipe?: string }).recipe;
    if (m.kind === "asr") {
      const text = Array.isArray(data) ? data.find((x) => typeof x === "string") : typeof data === "string" ? data : undefined;
      if (typeof text !== "string") throw new Error(data ? "The Space returned no text" : "The Space closed the connection without a result");
      Object.assign(run, { state: "succeeded", progress: 1, outputs: [{ url: "", kind: "text", text }], costCredits: creditsFor(m, { durationSec: r.durationSec ?? 60 }) } satisfies Partial<JobStatus>);
      return;
    }
    if (recipe === "separate") {
      const urls = findAllUrls(data);
      if (!urls.length) throw new Error("The Space returned no file");
      const labels = ["vocal", "background"];
      Object.assign(run, { state: "succeeded", progress: 1, outputs: urls.slice(0, 2).map((url, i) => ({ url, kind: "audio" as const, label: labels[i] })), costCredits: creditsFor(m, { durationSec: r.durationSec ?? 60 }) } satisfies Partial<JobStatus>);
      return;
    }
    const url = findUrl(data, recipe === "upscale" ? 1 : 0);
    if (!url) throw new Error(data ? "The Space returned no file" : "The Space closed the connection without a result");
    const seedOut = Array.isArray(data) && typeof data[1] === "number" ? data[1] : r.seed;
    Object.assign(run, {
      state: "succeeded",
      progress: 1,
      outputs: [{ url, kind: outputKind(m), durationSec: m.kind === "video" ? Math.min(r.durationSec ?? 3, m.maxDurationSec ?? 5) : undefined }],
      costCredits: creditsFor(m, { durationSec: Math.min(r.durationSec ?? 3, m.maxDurationSec ?? 5) }),
      seed: seedOut,
    } satisfies Partial<JobStatus>);
  } catch (e) {
    const err = e as { message?: string; errorKind?: JobStatus["errorKind"] };
    const msg = String(err?.message ?? JSON.stringify(e)).slice(0, 500);
    Object.assign(run, { state: "failed", error: msg, errorKind: err.errorKind ?? classifyError(msg) });
  } finally {
    clearTimeout(timer);
  }
};

export const hfAdapter: ToolAdapter = {
  id: "hf-gradio",
  capabilities: ["t2i", "i2i", "edit", "ref-id", "t2v", "i2v", "flf2v", "upscale", "t2m", "t2a", "lipsync", "avatar", "isolate", "asr"],
  async estimate(m, r) {
    return { credits: creditsFor(m, { durationSec: Math.min(r.durationSec ?? 3, m.maxDurationSec ?? 5) }), etaSec: etaFor(m, r) };
  },
  async submit(m, r, key) {
    const existing = state.byKey.get(key);
    if (existing) return { jobId: existing };
    const jobId = `hf_${randomUUID()}`;
    state.byKey.set(key, jobId);
    state.runs.set(jobId, { state: "queued", model: m, startedAt: Date.now() });
    void runJob(jobId, m, r);
    return { jobId };
  },
  async status(jobId) {
    const run = state.runs.get(jobId);
    if (!run) return { state: "failed", error: "This job is not known to this server (it restarted). Nothing was produced.", errorKind: "lost" };
    const { model: _m, startedAt: _s, cancel: _c, ...st } = run;
    return st;
  },
  async cancel(jobId) {
    const run = state.runs.get(jobId);
    if (run && (run.state === "queued" || run.state === "running")) {
      run.cancel?.();
      Object.assign(run, { state: "failed", error: "Cancelled", errorKind: "provider" });
    }
  },
};
