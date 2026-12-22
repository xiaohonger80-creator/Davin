import { moderateOutput, moderatePrompt } from "../platform/moderation";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdir, stat, writeFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import {
  applyOverrides,
  applyPresets,
  computeHealth,
  creditsFor,
  getAdapter,
  loadRegistry,
  route,
  type Candidate,
  type GenRequest,
  type JobStatus,
  type ModelEntry,
  type ModelOverride,
  type Preference,
  type ToolAdapter,
} from "@kvaos/adapters";
import { and, desc, eq, getDb, gte, ledger, newId, storageDir, tables } from "@kvaos/db";
import { checkSpend, type GuardDecision } from "@kvaos/shared";
import { assetsDir } from "../project";
import { skillBoosts } from "../memory";

/* ------------------------------------------------------------------ */
/* Models: YAML registry + admin overrides + health from recent jobs    */
/* ------------------------------------------------------------------ */

export const activeModels = async (): Promise<ModelEntry[]> => {
  const rows = await (await getDb()).select().from(tables.modelOverrides);
  const map: Record<string, ModelOverride> = {};
  for (const r of rows) map[r.modelId] = r.patch as ModelOverride;
  return applyOverrides(loadRegistry(), map);
};

export const modelHealth = async (now = new Date()) => {
  const since = new Date(now.getTime() - 30 * 60_000);
  const rows = await (await getDb())
    .select({ modelId: tables.genJobs.modelId, status: tables.genJobs.status, errorKind: tables.genJobs.errorKind, at: tables.genJobs.finishedAt })
    .from(tables.genJobs)
    .where(gte(tables.genJobs.finishedAt, since));
  return computeHealth(
    rows.filter((r) => r.at && (r.status === "succeeded" || r.status === "failed") && r.errorKind !== "input").map((r) => ({ modelId: r.modelId, ok: r.status === "succeeded", errorKind: r.errorKind, at: r.at! })),
    now,
  );
};

/** Admin: force a model up/degraded/down or change its pricing (merged over the YAML). `null` removes the override. */
export const setModelOverride = async (modelId: string, patch: ModelOverride | null, by?: string) => {
  const db = await getDb();
  if (!patch) return db.delete(tables.modelOverrides).where(eq(tables.modelOverrides.modelId, modelId));
  await db
    .insert(tables.modelOverrides)
    .values({ modelId, patch, updatedBy: by ?? null })
    .onConflictDoUpdate({ target: tables.modelOverrides.modelId, set: { patch, updatedBy: by ?? null, updatedAt: new Date() } });
};

/* ------------------------------------------------------------------ */
/* Spend context for the guard                                         */
/* ------------------------------------------------------------------ */

export type Approval =
  /** Davin under an approved plan (or L3 auto-approve budget). */
  | { kind: "plan"; autoApproveBudget?: number }
  /**
   * The user clicked Generate next to this estimate in the app. For a batch (storyboard), `pool` is shared by
   * every call so the batch as a whole never spends more than the approved total.
   */
  | { kind: "user"; credits: number; pool?: { remaining: number } };

export const spendDecision = async (a: { workspaceId: string; projectId?: string | null; estimate: number; approval: Approval }): Promise<GuardDecision & { context: Record<string, number | string | null> }> => {
  const db = await getDb();
  const [ws] = await db.select().from(tables.workspaces).where(eq(tables.workspaces.id, a.workspaceId));
  const balance = await ledger.balance(db, a.workspaceId);
  const dailyCommitted = await ledger.committed(db, { workspaceId: a.workspaceId, since: ledger.startOfDay() });
  let plan: { status: string; budget: number; committed: number } | null = null;
  let projectCommitted = 0;
  if (a.projectId) {
    const [project] = await db.select().from(tables.projects).where(eq(tables.projects.id, a.projectId));
    const [p] = await db.select().from(tables.plans).where(eq(tables.plans.projectId, a.projectId)).orderBy(desc(tables.plans.createdAt)).limit(1);
    projectCommitted = await ledger.committed(db, { workspaceId: a.workspaceId, projectId: a.projectId });
    if (p) {
      const est = Number((p.plan as { totalEstimateCredits?: number }).totalEstimateCredits ?? 0);
      const budget = project && project.budgetCredits > 0 ? project.budgetCredits : est;
      const committed = p.approvedAt ? await ledger.committed(db, { workspaceId: a.workspaceId, projectId: a.projectId, since: p.approvedAt }) : 0;
      plan = { status: p.status, budget, committed };
    }
  }
  const d = checkSpend({
    estimate: a.estimate,
    balance,
    dailyCommitted,
    dailyCap: ws?.dailyCapCredits ?? 500,
    plan,
    projectCommitted,
    userApprovedCredits: a.approval.kind === "user" ? (a.approval.pool ? a.approval.pool.remaining : a.approval.credits) : undefined,
    autoApproveBudget: a.approval.kind === "plan" ? a.approval.autoApproveBudget : undefined,
  });
  return { ...d, context: { balance, dailyCommitted, dailyCap: ws?.dailyCapCredits ?? 500, planBudget: plan?.budget ?? null, planCommitted: plan?.committed ?? null } };
};

/** One notification when today's paid generation first crosses 80 % of the workspace's daily cap. */
const budgetAlert = async (workspaceId: string, projectId: string | undefined, before: number) => {
  const db = await getDb();
  const [ws] = await db.select().from(tables.workspaces).where(eq(tables.workspaces.id, workspaceId));
  const cap = ws?.dailyCapCredits ?? 500;
  const after = await ledger.committed(db, { workspaceId, since: ledger.startOfDay() });
  if (cap > 0 && before < cap * 0.8 && after >= cap * 0.8) {
    const { notify } = await import("../notify");
    await notify({ workspaceId, projectId, kind: "budget_80", title: `💰 ${Math.round((after / cap) * 100)} % of today's generation budget used (${after}/${cap} credits)`, link: "/app/settings/usage" });
  }
};

/* ------------------------------------------------------------------ */
/* Media paths                                                         */
/* ------------------------------------------------------------------ */

export const libraryDir = (workspaceId: string) => join(storageDir(), "workspaces", workspaceId, "library");

/** "asset:<path>" → project asset file; "library:<entity>/<file>" → workspace library file; URLs pass through. */
export const resolveMedia = (src: string | undefined, ctx: { projectId?: string | null; workspaceId: string }): string | undefined => {
  if (!src) return undefined;
  if (/^https?:\/\//.test(src) || src.startsWith("mock://")) return src;
  const safe = (root: string, rel: string) => {
    const p = resolve(root, rel);
    if (!p.startsWith(resolve(root))) throw new Error(`Path escapes its folder: ${src}`);
    return p;
  };
  if (src.startsWith("asset:")) {
    if (!ctx.projectId) throw new Error("asset: media needs a project");
    return safe(assetsDir(ctx.projectId), src.slice(6));
  }
  if (src.startsWith("library:")) return safe(libraryDir(ctx.workspaceId), src.slice(8));
  if (isAbsolute(src)) throw new Error("Use asset:<path> or library:<path>, not a file path");
  throw new Error(`Unknown media reference: ${src}`);
};

/* ------------------------------------------------------------------ */
/* Generation                                                          */
/* ------------------------------------------------------------------ */

export type GenerateInput = {
  workspaceId: string;
  projectId: string;
  /** Who asked: "davin", "user", "storyboard"… (Usage page by agent). */
  agent: string;
  request: GenRequest;
  preference?: Preference;
  style?: string;
  pinnedModel?: string;
  cameraPreset?: string | null;
  vfxPreset?: string | null;
  approval: Approval;
  shotId?: string;
  nodeId?: string;
  /** Same key → same job (a retry of the same request never submits again). Default: hash of the request. */
  idempotencyKey?: string;
  /** Extra provenance (entities used, variant number…). */
  provenance?: Record<string, unknown>;
  /** At most this many models are tried (fallback chain). */
  maxAttempts?: number;
};

export type GenerateDeps = {
  adapter?: (id: string) => ToolAdapter | undefined;
  /** Download a finished output. Tests inject fake media. */
  fetchOutput?: (url: string) => Promise<Buffer>;
  pollMs?: number;
  /** Give up waiting (the job keeps its hold until `reconcileJobs` confirms it failed). */
  waitTimeoutMs?: number;
  onProgress?: (e: { jobId: string; modelId: string; state: string; progress?: number; queuePosition?: number }) => void;
  models?: ModelEntry[];
};

export type Attempt = { modelId: string; jobId?: string; outcome: "succeeded" | "failed" | "skipped" | "blocked"; error?: string; errorKind?: string; credits?: number };

export type GenerateResult =
  | { ok: true; jobId: string; model: ModelEntry; asset: GenAsset; costCredits: number; prompt: string; seed?: number; attempts: Attempt[]; text?: string; extraAssets?: (GenAsset & { label?: string })[] }
  | { ok: false; code: string; reason: string; attempts: Attempt[]; estimate?: number };

export type GenAsset = { id: string; path: string; kind: "image" | "video" | "audio" | "text"; durationSec?: number; width?: number; height?: number };

const sha = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 32);

const run = (cmd: string, args: string[]) =>
  new Promise<string>((ok, fail) => execFile(cmd, args, { maxBuffer: 10e6 }, (err, out, errOut) => (err ? fail(new Error(`${cmd}: ${String(errOut).slice(-300) || err.message}`)) : ok(String(out)))));

export const probeMedia = async (file: string) => {
  const out = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration:stream=codec_type,width,height", "-of", "json", file]);
  const j = JSON.parse(out) as { format?: { duration?: string }; streams?: { codec_type: string; width?: number; height?: number }[] };
  const v = j.streams?.find((s) => s.codec_type === "video");
  const d = Number(j.format?.duration);
  return { width: v?.width, height: v?.height, durationSec: Number.isFinite(d) && d > 0 ? d : undefined };
};

export const sniff = (buf: Buffer): { ext: string; mime: string; kind: "image" | "video" | "audio" } | null => {
  const h = buf.subarray(0, 16);
  if (h.toString("ascii", 0, 4) === "RIFF" && h.toString("ascii", 8, 12) === "WAVE") return { ext: "wav", mime: "audio/wav", kind: "audio" };
  if (h.toString("ascii", 0, 3) === "ID3" || (h[0] === 0xff && (h[1]! & 0xe0) === 0xe0 && h[1] !== 0xd8)) return { ext: "mp3", mime: "audio/mpeg", kind: "audio" };
  if (h.toString("ascii", 0, 4) === "fLaC") return { ext: "flac", mime: "audio/flac", kind: "audio" };
  if (h.toString("ascii", 0, 4) === "OggS") return { ext: "ogg", mime: "audio/ogg", kind: "audio" };
  if (h.toString("ascii", 4, 8) === "ftyp" && /^M4A|^M4B/.test(h.toString("ascii", 8, 12))) return { ext: "m4a", mime: "audio/mp4", kind: "audio" };
  if (h[0] === 0x89 && h.toString("ascii", 1, 4) === "PNG") return { ext: "png", mime: "image/png", kind: "image" };
  if (h[0] === 0xff && h[1] === 0xd8) return { ext: "jpg", mime: "image/jpeg", kind: "image" };
  if (h.toString("ascii", 0, 4) === "RIFF" && h.toString("ascii", 8, 12) === "WEBP") return { ext: "webp", mime: "image/webp", kind: "image" };
  if (h.toString("ascii", 4, 8) === "ftyp") return { ext: "mp4", mime: "video/mp4", kind: "video" };
  if (h[0] === 0x1a && h[1] === 0x45 && h[2] === 0xdf && h[3] === 0xa3) return { ext: "webm", mime: "video/webm", kind: "video" };
  return null;
};

const defaultFetch = async (url: string) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`Download HTTP ${res.status}`);
  const len = Number(res.headers.get("content-length") ?? 0);
  if (len > 300e6) throw new Error("Output too large");
  return Buffer.from(await res.arrayBuffer());
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const updateJob = async (id: string, patch: Partial<typeof tables.genJobs.$inferInsert>) =>
  (await getDb()).update(tables.genJobs).set({ ...patch, updatedAt: new Date() }).where(eq(tables.genJobs.id, id));

/** Saves the output as a project asset with full provenance. */
const storeOutput = async (a: { projectId: string; jobId: string; buf: Buffer; model: ModelEntry; prompt: string; req: GenRequest; seed?: number; cost: number; extra: Record<string, unknown>; text?: boolean; suffix?: string }) => {
  const kind = a.text ? { ext: "txt", mime: "text/plain", kind: "text" as const } : sniff(a.buf);
  if (!kind) throw new Error("The provider returned a file that is not an image, video or audio");
  const dir = join(assetsDir(a.projectId), "gen");
  await mkdir(dir, { recursive: true });
  const id = newId("ast");
  const rel = `gen/${a.jobId}${a.suffix ? `_${a.suffix}` : ""}.${kind.ext}`;
  const file = join(assetsDir(a.projectId), rel);
  await writeFile(file, a.buf);
  const probe = a.text ? { width: undefined, height: undefined, durationSec: undefined } : await probeMedia(file).catch(() => ({ width: undefined, height: undefined, durationSec: undefined }));
  const provenance = {
    jobId: a.jobId,
    model: a.model.id,
    modelName: a.model.name,
    provider: a.model.provider,
    prompt: a.prompt,
    userPrompt: a.req.prompt,
    negativePrompt: a.req.negativePrompt,
    seed: a.seed,
    mode: a.req.mode,
    aspect: a.req.aspect,
    durationSec: a.req.durationSec,
    inputs: { image: a.req.image, endImage: a.req.endImage, refImages: a.req.refImages, audio: a.req.audio, video: a.req.video },
    costCredits: a.cost,
    createdAt: new Date().toISOString(),
    ...a.extra,
  };
  await (await getDb()).insert(tables.assets).values({
    id,
    projectId: a.projectId,
    kind: kind.kind,
    path: rel,
    originalName: `${a.model.id}-${a.jobId.slice(-6)}${a.suffix ? `-${a.suffix}` : ""}.${kind.ext}`,
    mime: kind.mime,
    sizeBytes: (await stat(file)).size,
    meta: { ...probe, generated: true },
    provenance,
  });
  return { id, path: rel, kind: kind.kind, ...probe };
};

/**
 * Route → guard → hold → submit (idempotent) → status until done → capture the exact cost, or release and fall
 * back to the next model. A job is resubmitted only after its status says it failed; a model already tried for
 * this request is never tried again, so nothing is charged twice.
 */
export const generate = async (input: GenerateInput, deps: GenerateDeps = {}): Promise<GenerateResult> => {
  const db = await getDb();
  const attempts: Attempt[] = [];
  const models = deps.models ?? (await activeModels());
  const health = await modelHealth();
  const { request } = input;
  const ctx = { projectId: input.projectId, workspaceId: input.workspaceId };
  const resolved: GenRequest = {
    ...request,
    image: resolveMedia(request.image, ctx),
    endImage: resolveMedia(request.endImage, ctx),
    audio: resolveMedia(request.audio, ctx),
    video: resolveMedia(request.video, ctx),
    refImages: request.refImages?.map((r) => resolveMedia(r, ctx)!).filter(Boolean),
  };
  const baseKey = input.idempotencyKey ?? sha({ p: input.projectId, s: input.shotId, r: request, c: input.cameraPreset, v: input.vfxPreset, pin: input.pinnedModel, pref: input.preference });
  const maxAttempts = input.maxAttempts ?? 3;
  const pool = input.approval.kind === "user" ? input.approval.pool : undefined;
  const tried: string[] = [];
  let lastErr: { code: string; reason: string } = { code: "no_model", reason: "No model can do this request." };

  // Moderation before generation (Phase 7): a clear violation never reaches a provider or holds credits.
  if (request.prompt?.trim()) {
    try {
      await moderatePrompt(db, request.prompt, { workspaceId: input.workspaceId, projectId: input.projectId, refType: "prompt" });
    } catch (e) {
      return { ok: false, code: "moderation_blocked", reason: (e as Error).message, attempts } as GenerateResult;
    }
  }

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const { candidates, rejected } = route(models, { kind: request.kind, mode: request.mode, durationSec: request.durationSec, aspect: request.aspect, style: input.style, preference: input.preference, pinned: input.pinnedModel, exclude: tried, needs: { characterRef: (request.refImages?.length ?? 0) > 0 }, boosts: await skillBoosts(input.workspaceId).catch(() => ({})) }, health);
    const c: Candidate | undefined = candidates[0];
    if (!c) {
      if (attempt === 0) lastErr = { code: "no_model", reason: `No available model for ${request.kind}/${request.mode}: ${rejected.map((r) => `${r.id} (${r.reason})`).join(", ") || "none registered"}` };
      break;
    }
    const model = c.model;
    tried.push(model.id);
    const adapter = (deps.adapter ?? getAdapter)(model.adapter);
    if (!adapter) {
      attempts.push({ modelId: model.id, outcome: "skipped", error: `no adapter ${model.adapter}` });
      continue;
    }
    const key = `${baseKey}:${model.id}`;
    const prompt = applyPresets(request.prompt, model.id, [input.cameraPreset, input.vfxPreset]);
    const est = (await adapter.estimate(model, { ...resolved, prompt })).credits;

    // Same request already submitted to this model? Check its status first; never submit it again.
    const [existing] = await db.select().from(tables.genJobs).where(eq(tables.genJobs.idempotencyKey, key));
    let jobId: string;
    let providerJobId: string | null;
    if (existing && existing.status === "succeeded" && existing.assetId) {
      const [asset] = await db.select().from(tables.assets).where(eq(tables.assets.id, existing.assetId));
      if (asset) {
        attempts.push({ modelId: model.id, jobId: existing.id, outcome: "succeeded", credits: existing.costCredits ?? 0 });
        const m = asset.meta as { durationSec?: number; width?: number; height?: number };
        return { ok: true, jobId: existing.id, model, asset: { id: asset.id, path: asset.path, kind: asset.kind as GenAsset["kind"], ...m }, costCredits: existing.costCredits ?? 0, prompt, attempts };
      }
    }
    if (existing && existing.status === "failed") {
      attempts.push({ modelId: model.id, jobId: existing.id, outcome: "failed", error: existing.error ?? "failed earlier", errorKind: existing.errorKind ?? undefined });
      continue;
    }
    if (existing) {
      jobId = existing.id;
      providerJobId = existing.providerJobId;
    } else {
      const decision = await spendDecision({ workspaceId: input.workspaceId, projectId: input.projectId, estimate: est, approval: input.approval });
      if (!decision.allow) {
        attempts.push({ modelId: model.id, outcome: "blocked", error: decision.reason, credits: est });
        return { ok: false, code: decision.code, reason: decision.reason, attempts, estimate: est };
      }
      jobId = newId("job");
      await db.insert(tables.genJobs).values({
        id: jobId,
        workspaceId: input.workspaceId,
        projectId: input.projectId,
        shotId: input.shotId ?? null,
        nodeId: input.nodeId ?? null,
        agent: input.agent,
        modelId: model.id,
        adapter: model.adapter,
        idempotencyKey: key,
        status: "queued",
        request: { ...request, prompt, userPrompt: request.prompt, cameraPreset: input.cameraPreset, vfxPreset: input.vfxPreset },
        estimateCredits: est,
        attempts: 1,
      });
      await ledger.hold(db, { workspaceId: input.workspaceId, jobId, amount: est, projectId: input.projectId, modelId: model.id, agent: input.agent, reason: `hold ${model.id}` });
      if (pool) pool.remaining -= est;
      try {
        providerJobId = (await adapter.submit(model, { ...resolved, prompt }, key)).jobId;
        await updateJob(jobId, { providerJobId, status: "running" });
      } catch (e) {
        const msg = (e as Error).message;
        await updateJob(jobId, { status: "failed", error: msg, errorKind: "provider", finishedAt: new Date() });
        await ledger.release(db, jobId, "submit failed");
        if (pool) pool.remaining += est;
        attempts.push({ modelId: model.id, jobId, outcome: "failed", error: msg, errorKind: "provider" });
        lastErr = { code: "provider", reason: msg };
        continue;
      }
    }

    // Wait for the provider.
    const pollMs = deps.pollMs ?? 2000;
    const deadline = Date.now() + (deps.waitTimeoutMs ?? Math.max(15 * 60_000, model.latencyP50Sec * 15_000));
    let st: JobStatus = { state: "running" };
    while (Date.now() < deadline) {
      st = await adapter.status(providerJobId!);
      deps.onProgress?.({ jobId, modelId: model.id, state: st.state, progress: st.progress, queuePosition: st.queuePosition });
      if (st.state === "succeeded" || st.state === "failed") break;
      await updateJob(jobId, { progress: st.progress ?? 0 });
      await sleep(pollMs);
    }
    if (st.state !== "succeeded" && st.state !== "failed") {
      // Not confirmed failed: keep the hold; reconcileJobs() settles it later. Do not submit elsewhere blindly.
      attempts.push({ modelId: model.id, jobId, outcome: "failed", error: "Still running after the wait limit; it will be settled when it finishes", errorKind: "timeout" });
      return { ok: false, code: "timeout", reason: `${model.name} is still working on it. Check back later (job ${jobId}).`, attempts };
    }
    if (st.state === "failed") {
      await updateJob(jobId, { status: "failed", error: st.error ?? "failed", errorKind: st.errorKind ?? "provider", finishedAt: new Date() });
      await ledger.release(db, jobId, `failed: ${st.errorKind ?? "provider"}`);
      if (pool && !existing) pool.remaining += est;
      attempts.push({ modelId: model.id, jobId, outcome: "failed", error: st.error, errorKind: st.errorKind });
      lastErr = { code: st.errorKind ?? "provider", reason: st.error ?? "The model failed" };
      if (st.errorKind === "input") break; // other models would fail the same way
      continue;
    }
    // Success: download, store, capture the exact cost (never more than was held).
    try {
      const out = st.outputs?.[0];
      if (!out) throw new Error("No output");
      const isText = out.kind === "text";
      const buf = isText ? Buffer.from(out.text ?? "", "utf8") : await (deps.fetchOutput ?? defaultFetch)(out.url);
      const baseExtra = { ...input.provenance, cameraPreset: input.cameraPreset, vfxPreset: input.vfxPreset, shotId: input.shotId, nodeId: input.nodeId, agent: input.agent };
      const assetDraft = await storeOutput({ projectId: input.projectId, jobId, buf, model, prompt, req: request, seed: st.seed, cost: 0, extra: { ...baseExtra, label: out.label }, text: isText, suffix: out.label });
      // More than one output (e.g. vocal + background stems): each becomes its own asset.
      const extraAssets = [];
      for (const more of (st.outputs ?? []).slice(1)) {
        const b = more.kind === "text" ? Buffer.from(more.text ?? "", "utf8") : await (deps.fetchOutput ?? defaultFetch)(more.url);
        extraAssets.push({ label: more.label, ...(await storeOutput({ projectId: input.projectId, jobId, buf: b, model, prompt, req: request, seed: st.seed, cost: 0, extra: { ...baseExtra, label: more.label, part: true }, text: more.kind === "text", suffix: more.label ?? `out${extraAssets.length + 2}` })) });
      }
      const actualUnits = model.kind === "video" ? (assetDraft.durationSec ?? out.durationSec ?? request.durationSec) : undefined;
      const cost = Math.min(est, st.costCredits ?? creditsFor(model, { durationSec: actualUnits }));
      const before = await ledger.committed(db, { workspaceId: input.workspaceId, since: ledger.startOfDay() });
      await ledger.capture(db, jobId, cost, `${model.id}${actualUnits ? ` ${actualUnits.toFixed(1)} s` : ""}`);
      await budgetAlert(input.workspaceId, input.projectId, before).catch(() => {});
      if (pool && !existing) pool.remaining += est - cost;
      const [assetRow] = await db.select().from(tables.assets).where(eq(tables.assets.id, assetDraft.id));
      await db.update(tables.assets).set({ provenance: { ...(assetRow!.provenance as object), costCredits: cost } }).where(eq(tables.assets.id, assetDraft.id));
      await updateJob(jobId, { status: "succeeded", progress: 1, outputs: st.outputs, costCredits: cost, assetId: assetDraft.id, finishedAt: new Date() });
      attempts.push({ modelId: model.id, jobId, outcome: "succeeded", credits: cost });
      // Moderation after generation: outputs from sensitive prompts wait in the admin queue (not blocked).
      await moderateOutput(db, { workspaceId: input.workspaceId, projectId: input.projectId, refType: "asset", refId: assetDraft.id, prompt: request.prompt ?? "" }).catch(() => null);
      return { ok: true, jobId, model, asset: assetDraft, costCredits: cost, prompt, seed: st.seed, attempts, text: isText ? out.text : undefined, extraAssets };
    } catch (e) {
      const msg = `Output unusable: ${(e as Error).message}`;
      await updateJob(jobId, { status: "failed", error: msg, errorKind: "provider", finishedAt: new Date() });
      await ledger.release(db, jobId, "output unusable");
      if (pool && !existing) pool.remaining += est;
      attempts.push({ modelId: model.id, jobId, outcome: "failed", error: msg, errorKind: "provider" });
      lastErr = { code: "provider", reason: msg };
    }
  }
  if (lastErr.code === "quota" && !process.env.HF_TOKEN)
    lastErr = {
      code: "quota",
      reason: `${lastErr.reason}. The free Hugging Face GPU quota for anonymous use is used up. It resets after a while; a free Hugging Face token (HF_TOKEN in .env, added by the workspace owner) gives a larger daily quota. No credits were charged.`,
    };
  return { ok: false, code: lastErr.code, reason: lastErr.reason, attempts };
};

/**
 * Stuck jobs: anything still queued/running after its time limit gets a status check. Only a confirmed failure
 * (or a job the provider no longer knows) releases the hold; a finished one is left for its waiter.
 */
export const reconcileJobs = async (deps: { adapter?: (id: string) => ToolAdapter | undefined; olderThanMs?: number } = {}) => {
  const db = await getDb();
  const cutoff = new Date(Date.now() - (deps.olderThanMs ?? 20 * 60_000));
  const stuck = (await db.select().from(tables.genJobs).where(and(eq(tables.genJobs.status, "running")))).filter((j) => j.updatedAt < cutoff);
  const queued = (await db.select().from(tables.genJobs).where(eq(tables.genJobs.status, "queued"))).filter((j) => j.updatedAt < cutoff);
  let released = 0;
  for (const j of [...stuck, ...queued]) {
    const adapter = (deps.adapter ?? getAdapter)(j.adapter);
    const st: JobStatus = j.providerJobId && adapter ? await adapter.status(j.providerJobId) : { state: "failed", error: "Never reached the provider", errorKind: "lost" };
    if (st.state === "failed") {
      await updateJob(j.id, { status: "failed", error: st.error ?? "failed", errorKind: st.errorKind ?? "lost", finishedAt: new Date() });
      if (await ledger.release(db, j.id, "stuck job confirmed failed")) released++;
    }
  }
  return { checked: stuck.length + queued.length, released };
};

export const jobsForProject = async (projectId: string, limit = 50) =>
  (await getDb()).select().from(tables.genJobs).where(eq(tables.genJobs.projectId, projectId)).orderBy(desc(tables.genJobs.createdAt)).limit(limit);
