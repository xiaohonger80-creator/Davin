import { creditsFor, etaFor } from "./router";
import type { GenRequest, JobStatus, ModelEntry, ToolAdapter } from "./types";

/**
 * Deterministic adapter for tests and offline demos: no network. Behaviour per model id can be set with
 * `mock.behave(id, {...})`. `mock.calls` counts real provider submissions per idempotency key.
 */
export type MockBehaviour = { fail?: JobStatus["errorKind"]; failMessage?: string; outputUrl?: string; costFactor?: number; pendingPolls?: number; throwOnSubmit?: boolean };

export const createMockAdapter = (id = "mock") => {
  const behaviour = new Map<string, MockBehaviour>();
  const jobs = new Map<string, { model: ModelEntry; req: GenRequest; polls: number }>();
  const byKey = new Map<string, string>();
  const calls: { key: string; modelId: string; req: GenRequest }[] = [];
  let n = 0;
  const adapter: ToolAdapter & { behave: (modelId: string, b: MockBehaviour) => void; calls: typeof calls; reset: () => void } = {
    id,
    capabilities: ["t2i", "i2i", "ref-id", "edit", "t2v", "i2v", "flf2v", "upscale"],
    behave: (modelId, b) => void behaviour.set(modelId, b),
    calls,
    reset: () => {
      behaviour.clear();
      jobs.clear();
      byKey.clear();
      calls.length = 0;
    },
    async estimate(m, r) {
      return { credits: creditsFor(m, r), etaSec: etaFor(m, r) };
    },
    async submit(m, r, key) {
      const existing = byKey.get(key);
      if (existing) return { jobId: existing };
      if (behaviour.get(m.id)?.throwOnSubmit) throw new Error(`${m.id} submit failed (provider unreachable)`);
      const jobId = `mock_${++n}`;
      byKey.set(key, jobId);
      jobs.set(jobId, { model: m, req: r, polls: 0 });
      calls.push({ key, modelId: m.id, req: r });
      return { jobId };
    },
    async status(jobId) {
      const j = jobs.get(jobId);
      if (!j) return { state: "failed", error: "unknown job", errorKind: "lost" };
      const b = behaviour.get(j.model.id) ?? {};
      j.polls++;
      if (j.polls <= (b.pendingPolls ?? 0)) return { state: "running", progress: j.polls / ((b.pendingPolls ?? 0) + 1) };
      if (b.fail) return { state: "failed", error: b.failMessage ?? `${j.model.id} failed (${b.fail})`, errorKind: b.fail };
      const durationSec = j.model.kind === "video" ? Math.min(j.req.durationSec ?? 3, j.model.maxDurationSec ?? 99) : undefined;
      return {
        state: "succeeded",
        progress: 1,
        outputs: [{ url: b.outputUrl ?? `mock://${j.model.id}/${jobId}`, kind: j.model.kind === "video" ? "video" : "image", durationSec }],
        costCredits: Math.round(creditsFor(j.model, { durationSec }) * (b.costFactor ?? 1)),
        seed: j.req.seed ?? 42,
      };
    },
  };
  return adapter;
};
