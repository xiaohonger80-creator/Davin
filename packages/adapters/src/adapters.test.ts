import { describe, expect, it } from "vitest";
import {
  applyOverrides,
  applyPresets,
  buildCall,
  classifyError,
  computeHealth,
  createMockAdapter,
  creditsFor,
  dims,
  findUrl,
  loadPresets,
  loadRegistry,
  route,
  type ModelEntry,
} from "./index";

const registry = loadRegistry();
const byId = (id: string) => registry.find((m) => m.id === id)!;

describe("registry", () => {
  it("loads valid entries with at least 2 image, 3 video, 1 upscaler model", () => {
    const ids = registry.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(registry.filter((m) => m.kind === "image").length).toBeGreaterThanOrEqual(2);
    expect(registry.filter((m) => m.kind === "video").length).toBeGreaterThanOrEqual(3);
    expect(registry.filter((m) => m.kind === "upscale").length).toBeGreaterThanOrEqual(1);
    const modes = new Set(registry.filter((m) => m.kind === "video").flatMap((m) => m.modes));
    for (const mode of ["t2v", "i2v", "flf2v"]) expect(modes.has(mode)).toBe(true);
  });

  it("applies admin overrides over the YAML entry", () => {
    const [m] = applyOverrides([byId("wan22-i2v")], { "wan22-i2v": { status: "down", quality: { motion: 2 } } });
    expect(m!.status).toBe("down");
    expect(m!.quality.motion).toBe(2);
    expect(m!.quality.realism).toBe(byId("wan22-i2v").quality.realism);
  });
});

describe("presets", () => {
  const { camera, vfx } = loadPresets();
  it("ships ≥ 60 camera and ≥ 20 VFX presets with Khmer + English labels", () => {
    expect(camera.length).toBeGreaterThanOrEqual(60);
    expect(vfx.length).toBeGreaterThanOrEqual(20);
    for (const p of [...camera, ...vfx]) {
      expect(p.label_km).toMatch(/[\u1780-\u17FF]/);
      expect(p.label_en.length).toBeGreaterThan(2);
      expect(p.model_overrides.default?.prompt_suffix).toBeTruthy();
    }
    for (const id of ["static_locked", "dolly_in", "truck_left", "pedestal_up", "crane_up", "orbit_360", "arc_left", "handheld", "fpv_drone", "bullet_time", "dolly_zoom_in", "whip_pan_left", "snorricam", "overhead", "low_angle_hero", "rack_focus", "slow_motion", "timelapse"]) {
      expect(camera.some((p) => p.id === id), id).toBe(true);
    }
  });

  it("uses the per-model override, else the default", () => {
    expect(applyPresets("A farmer in a rice field.", "ltx-video", ["crash_zoom_in"])).toBe("A farmer in a rice field, fast crash zoom in");
    expect(applyPresets("A farmer", "wan22-i2v", ["crash_zoom_in", "rain"])).toContain("crash-zooms toward the subject");
    expect(applyPresets("A farmer", "wan22-i2v", ["crash_zoom_in", "rain"])).toContain("heavy rain");
    expect(() => applyPresets("x", "ltx-video", ["nope"])).toThrow(/Unknown preset/);
  });
});

describe("router", () => {
  it("prices per second / per image", () => {
    expect(creditsFor(byId("wan22-i2v"), { durationSec: 5 })).toBe(15);
    expect(creditsFor(byId("flux-schnell"), {})).toBe(1);
    expect(creditsFor(byId("ltx-video"), { durationSec: 2.2 })).toBe(6);
  });

  it("Fast picks the quick model, Best the high-quality one", () => {
    const req = { kind: "video" as const, mode: "i2v", durationSec: 5, aspect: "9:16" };
    expect(route(registry, { ...req, preference: "fast" }).candidates[0]!.model.id).toBe("ltx-video");
    expect(route(registry, { ...req, preference: "best" }).candidates[0]!.model.id).toBe("wan22-i2v");
    expect(route(registry, { ...req, preference: "balanced" }).candidates[0]!.model.id).toBe("wan22-i2v");
  });

  it("filters by mode, duration and aspect, and explains why", () => {
    const r = route(registry, { kind: "video", mode: "i2v", durationSec: 7, aspect: "16:9" });
    expect(r.candidates.map((c) => c.model.id)).toEqual(["ltx-video"]);
    expect(r.rejected.find((x) => x.id === "wan22-i2v")?.reason).toBe("max 5 s");
    expect(route(registry, { kind: "video", mode: "flf2v", durationSec: 3 }).candidates[0]!.model.id).toBe("wan22-flf2v");
    expect(route(registry, { kind: "image", mode: "ref-id", needs: { characterRef: true } }).candidates[0]!.model.id).toBe("flux-kontext");
  });

  it("skips down models, penalises degraded ones, and keeps a fallback chain", () => {
    const req = { kind: "video" as const, mode: "i2v", durationSec: 4, aspect: "16:9", preference: "best" as const };
    const chain = route(registry, req).candidates.map((c) => c.model.id);
    expect(chain[0]).toBe("wan22-i2v");
    expect(chain.length).toBeGreaterThanOrEqual(3);
    const down = route(registry, req, { "wan22-i2v": { status: "down", reason: "3 failures in a row" } });
    expect(down.candidates[0]!.model.id).toBe("wan21-i2v");
    expect(down.rejected.find((x) => x.id === "wan22-i2v")?.reason).toMatch(/down/);
    const degraded = route(registry, { ...req, preference: "balanced" }, { "wan22-i2v": { status: "degraded" } });
    expect(degraded.candidates[0]!.model.id).not.toBe("wan22-i2v");
    expect(route(registry, { ...req, exclude: ["wan22-i2v"] }).candidates[0]!.model.id).toBe("wan21-i2v");
    expect(route(registry, { ...req, preference: "fast", pinned: "wan21-i2v" }).candidates[0]!.model.id).toBe("wan21-i2v");
  });

  it("marks models whose key is missing as unavailable", () => {
    const m: ModelEntry = { ...byId("flux-schnell"), id: "paid-img", requiresEnv: "SOME_KEY" };
    expect(route([m], { kind: "image", mode: "t2i" }, {}, {}).rejected[0]!.reason).toBe("needs SOME_KEY in .env");
    expect(route([m], { kind: "image", mode: "t2i" }, {}, { SOME_KEY: "x" }).candidates).toHaveLength(1);
  });
});

describe("health", () => {
  const now = new Date("2026-12-22T10:00:00Z");
  const at = (minAgo: number) => new Date(now.getTime() - minAgo * 60_000);
  it("down after 3 failures in a row, degraded on quota or many failures, old events ignored", () => {
    const h = computeHealth(
      [
        { modelId: "a", ok: false, at: at(1) },
        { modelId: "a", ok: false, at: at(2) },
        { modelId: "a", ok: false, at: at(3) },
        { modelId: "b", ok: false, errorKind: "quota", at: at(1) },
        { modelId: "b", ok: true, at: at(2) },
        { modelId: "c", ok: true, at: at(1) },
        { modelId: "c", ok: false, at: at(2) },
        { modelId: "d", ok: false, at: at(90) },
        { modelId: "e", ok: true, at: at(1) },
      ],
      now,
    );
    expect(h.a!.status).toBe("down");
    expect(h.b).toEqual({ status: "degraded", reason: "provider quota reached" });
    expect(h.c!.status).toBe("degraded");
    expect(h.d).toBeUndefined();
    expect(h.e!.status).toBe("up");
  });
});

describe("Hugging Face recipes", () => {
  const handle = (v: Blob | string) => ({ handled: typeof v === "string" ? v : `blob:${v.size}` });
  it("maps aspect to model-friendly sizes", () => {
    expect(dims("16:9", 1024, 16)).toEqual({ width: 1024, height: 576 });
    expect(dims("9:16", 768, 32)).toEqual({ width: 448, height: 768 });
    expect(dims("1:1", 1024)).toEqual({ width: 1024, height: 1024 });
  });
  it("builds Space calls for each recipe", async () => {
    const flux = await buildCall(byId("flux-schnell"), { kind: "image", mode: "t2i", prompt: "p", aspect: "9:16", seed: 7 }, handle);
    expect(flux).toEqual({ endpoint: "/infer", args: { prompt: "p", seed: 7, randomize_seed: false, width: 576, height: 1024, num_inference_steps: 4 } });
    const ltx = await buildCall(byId("ltx-video"), { kind: "video", mode: "t2v", prompt: "p", aspect: "16:9", durationSec: 20 }, handle);
    expect(ltx.endpoint).toBe("/text_to_video");
    expect(ltx.args).toMatchObject({ mode: "text-to-video", duration_ui: 8, width_ui: 768, height_ui: 448, randomize_seed: true, input_image_filepath: null });
    const flf = await buildCall(byId("wan22-flf2v"), { kind: "video", mode: "flf2v", prompt: "p", image: "https://x/a.png", endImage: "https://x/b.png", durationSec: 3 }, handle);
    expect(flf.args).toMatchObject({ start_image_pil: { handled: "https://x/a.png" }, end_image_pil: { handled: "https://x/b.png" }, duration_seconds: 3 });
    await expect(buildCall(byId("wan22-i2v"), { kind: "video", mode: "i2v", prompt: "p" }, handle)).rejects.toThrow(/needs a start image/);
  });
  it("finds the output file in Gradio results", () => {
    expect(findUrl([{ url: "https://h/img.webp", path: "/tmp/x" }, 7])).toBe("https://h/img.webp");
    expect(findUrl([{ video: { url: "https://h/v.mp4" }, subtitles: null }, 1])).toBe("https://h/v.mp4");
    expect(findUrl([[{ url: "https://h/before.png" }, { url: "https://h/after.png" }], { url: "https://h/dl.png" }], 1)).toBe("https://h/dl.png");
    expect(findUrl(["https://h/v.mp4", 3])).toBe("https://h/v.mp4");
  });
  it("classifies provider errors", () => {
    expect(classifyError("You have exceeded your ZeroGPU runs limit")).toBe("quota");
    expect(classifyError("NSFW content detected")).toBe("safety");
    expect(classifyError("CUDA out of memory")).toBe("provider");
  });
});

describe("mock adapter", () => {
  it("is idempotent per key", async () => {
    const mock = createMockAdapter();
    const m = byId("flux-schnell");
    const a = await mock.submit(m, { kind: "image", mode: "t2i", prompt: "p" }, "k1");
    const b = await mock.submit(m, { kind: "image", mode: "t2i", prompt: "p" }, "k1");
    expect(a.jobId).toBe(b.jobId);
    expect(mock.calls).toHaveLength(1);
    expect((await mock.status(a.jobId)).state).toBe("succeeded");
  });
});
