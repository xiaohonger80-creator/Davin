import { missingEnv } from "./registry";
import type { GenRequest, ModelEntry, ModelStatus, Preference } from "./types";

/** What a shot needs. The router never hard-codes a model unless `pinned` names one. */
export type RouteRequest = {
  kind: ModelEntry["kind"];
  mode: string;
  /** Quality axis to optimise: realism, anime, motion, faces, text, product… */
  style?: string;
  durationSec?: number;
  aspect?: string;
  needs?: { characterRef?: boolean; cameraControl?: boolean; audio?: boolean };
  preference?: Preference;
  /** Use this model if it is eligible (the user named it). */
  pinned?: string;
  /** Models already tried for this shot (fallback chain). */
  exclude?: string[];
  /** Units for per-image / per-char pricing. */
  count?: number;
  chars?: number;
  /** Quality offsets per model learned from this workspace's QC results (skill memory). */
  boosts?: Record<string, number>;
};

export type Health = Record<string, { status: ModelStatus; reason?: string }>;

export type Candidate = { model: ModelEntry; score: number; credits: number; etaSec: number; status: ModelStatus; statusReason?: string };

/** Credits for one request from the entry's pricing (estimate = exact cost when the output matches the request). */
export const creditsFor = (m: ModelEntry, r: { durationSec?: number; count?: number; chars?: number }): number => {
  const p = m.pricing;
  switch (p.unit) {
    case "sec":
      return Math.ceil(p.credits * Math.max(1, Math.ceil(r.durationSec ?? 1)));
    case "min":
      return Math.ceil(p.credits * Math.max(1, Math.ceil((r.durationSec ?? 60) / 60)));
    case "char":
      return Math.ceil(p.credits * (r.chars ?? 0));
    case "image":
      return Math.ceil(p.credits * (r.count ?? 1));
    default:
      return Math.ceil(p.credits);
  }
};

export const etaFor = (m: ModelEntry, r: { durationSec?: number }) =>
  Math.round(m.latencyP50Sec * (m.kind === "video" ? Math.max(1, (r.durationSec ?? 3) / 3) : 1));

/** Section 5: score = quality(style) × w_q − cost × w_c − latency × w_l. */
export const WEIGHTS: Record<Preference, { q: number; c: number; l: number }> = {
  fast: { q: 10, c: 0.5, l: 1 },
  balanced: { q: 10, c: 1, l: 0.15 },
  best: { q: 10, c: 0.1, l: 0.01 },
};

const DEGRADED_PENALTY = 15;

export const qualityOf = (m: ModelEntry, style?: string) => {
  const q = m.quality;
  if (style && q[style] !== undefined) return q[style]!;
  if (q.default !== undefined) return q.default;
  const vals = Object.values(q);
  return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 5;
};

const aspectOk = (m: ModelEntry, aspect?: string) => !aspect || m.aspects.includes("any") || m.aspects.includes(aspect);

/**
 * Ranks the eligible models (best first) and says why the others were rejected. The ranked list is the fallback
 * chain: on failure or a safety block, the caller moves to the next candidate (after checking the job really failed).
 */
export const route = (
  models: ModelEntry[],
  req: RouteRequest,
  health: Health = {},
  env: Record<string, string | undefined> = process.env,
): { candidates: Candidate[]; rejected: { id: string; reason: string }[] } => {
  const pref = req.preference ?? "balanced";
  const w = WEIGHTS[pref];
  const rejected: { id: string; reason: string }[] = [];
  const candidates: Candidate[] = [];
  for (const m of models) {
    const reject = (reason: string) => rejected.push({ id: m.id, reason });
    if (m.kind !== req.kind) continue;
    if (!m.modes.includes(req.mode)) {
      reject(`no ${req.mode} mode`);
      continue;
    }
    if (req.exclude?.includes(m.id)) {
      reject("already tried for this shot");
      continue;
    }
    const env_ = missingEnv(m, env);
    if (env_) {
      reject(env_);
      continue;
    }
    const h = health[m.id];
    const status: ModelStatus = m.status === "down" || h?.status === "down" ? "down" : m.status === "degraded" || h?.status === "degraded" ? "degraded" : "up";
    if (status === "down") {
      reject(`down${h?.reason ? `: ${h.reason}` : ""}`);
      continue;
    }
    if (!aspectOk(m, req.aspect)) {
      reject(`no ${req.aspect} aspect`);
      continue;
    }
    if (req.durationSec && m.maxDurationSec && req.durationSec > m.maxDurationSec + 1e-9) {
      reject(`max ${m.maxDurationSec} s`);
      continue;
    }
    if (req.needs?.characterRef && !m.supports.characterRef && req.mode !== "i2v" && req.mode !== "flf2v") {
      reject("no character reference");
      continue;
    }
    const credits = creditsFor(m, req);
    const etaSec = etaFor(m, req);
    let score = (qualityOf(m, req.style) + (req.boosts?.[m.id] ?? 0)) * w.q - credits * w.c - etaSec * w.l + (m.priority ?? 0);
    if (req.needs?.cameraControl && m.supports.cameraControl) score += 5;
    if (status === "degraded") score -= DEGRADED_PENALTY;
    if (req.pinned === m.id) score += 1e6;
    candidates.push({ model: m, score: Math.round(score * 100) / 100, credits, etaSec, status, statusReason: h?.reason });
  }
  candidates.sort((a, b) => b.score - a.score || a.credits - b.credits || a.model.id.localeCompare(b.model.id));
  return { candidates, rejected };
};

/** The route request implied by a generation request. */
export const routeRequestFor = (g: GenRequest, extra: Partial<RouteRequest> = {}): RouteRequest => ({
  kind: g.kind,
  mode: g.mode,
  durationSec: g.durationSec,
  aspect: g.aspect,
  needs: { characterRef: (g.refImages?.length ?? 0) > 0 },
  ...extra,
});

/* ------------------------------------------------------------------ */
/* Health: up / degraded / down from recent job results                */
/* ------------------------------------------------------------------ */

export type JobEvent = { modelId: string; ok: boolean; errorKind?: string | null; at: Date };

/**
 * Last 30 minutes, newest 10 results per model:
 * - 3 failures in a row (newest first) → down
 * - newest failure was a provider quota limit → degraded ("quota")
 * - half or more failed (≥ 2 results) → degraded
 */
export const computeHealth = (events: JobEvent[], now = new Date(), windowMin = 30): Health => {
  const by = new Map<string, JobEvent[]>();
  for (const e of events) {
    if (now.getTime() - e.at.getTime() > windowMin * 60_000) continue;
    (by.get(e.modelId) ?? by.set(e.modelId, []).get(e.modelId)!).push(e);
  }
  const out: Health = {};
  for (const [id, list] of by) {
    const recent = list.sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, 10);
    let streak = 0;
    for (const e of recent) {
      if (e.ok) break;
      streak++;
    }
    const fails = recent.filter((e) => !e.ok).length;
    if (streak >= 3) out[id] = { status: "down", reason: `${streak} failures in a row` };
    else if (!recent[0]!.ok && recent[0]!.errorKind === "quota") out[id] = { status: "degraded", reason: "provider quota reached" };
    else if (recent.length >= 2 && fails / recent.length >= 0.5) out[id] = { status: "degraded", reason: `${fails}/${recent.length} recent jobs failed` };
    else out[id] = { status: "up" };
  }
  return out;
};
