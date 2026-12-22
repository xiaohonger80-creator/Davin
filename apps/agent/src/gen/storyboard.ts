import { createHash } from "node:crypto";
import { join } from "node:path";
import { creditsFor, route, type Preference } from "@kvaos/adapters";
import { asc, eq, getDb, inArray, newId, tables } from "@kvaos/db";
import { assetsDir } from "../project";
import { checkEntityConsent, entityContext, getEntity, updateEntity, type Entity } from "./entities";
import { faceSimilarity, FACE_THRESHOLD } from "./face";
import { activeModels, generate, libraryDir, modelHealth, type Approval, type GenerateDeps, type GenerateResult } from "./service";
import { buildRoughCut, swapIn } from "./timeline";

export type Shot = typeof tables.shots.$inferSelect & { entityIds: string[]; variants: string[]; meta: ShotMeta };
export type ShotMeta = {
  rev?: number;
  keyframePrompt?: string;
  face?: { score: number | null; same: boolean | null; detail?: string; entityId: string };
  attempts?: unknown[];
  imageModelUsed?: string;
  videoModelUsed?: string;
  /** Only a still (no motion) for this shot. */
  stillOnly?: boolean;
};

export type ShotInput = {
  title?: string;
  prompt: string;
  dialogue?: string;
  durationSec?: number;
  aspect?: string;
  cameraPreset?: string | null;
  vfxPreset?: string | null;
  entityIds?: string[];
  preference?: Preference;
  imageModel?: string | null;
  videoModel?: string | null;
  stillOnly?: boolean;
};

/* ------------------------------------------------------------------ */
/* Per-workspace concurrency                                           */
/* ------------------------------------------------------------------ */

type Sem = { active: number; queue: (() => void)[] };
const g = globalThis as unknown as { __kvaosSem?: Map<string, Sem> };
const sems = (g.__kvaosSem ??= new Map());

export const withSlot = async <T>(workspaceId: string, limit: number, fn: () => Promise<T>): Promise<T> => {
  const s = sems.get(workspaceId) ?? sems.set(workspaceId, { active: 0, queue: [] }).get(workspaceId)!;
  if (s.active >= Math.max(1, limit)) await new Promise<void>((r) => s.queue.push(r));
  s.active++;
  try {
    return await fn();
  } finally {
    s.active--;
    s.queue.shift()?.();
  }
};

/* ------------------------------------------------------------------ */
/* Shots                                                               */
/* ------------------------------------------------------------------ */

export const listShots = async (projectId: string) =>
  (await (await getDb()).select().from(tables.shots).where(eq(tables.shots.projectId, projectId)).orderBy(asc(tables.shots.idx))) as Shot[];

export const getShot = async (id: string) => {
  const [s] = await (await getDb()).select().from(tables.shots).where(eq(tables.shots.id, id));
  return (s as Shot) ?? null;
};

const clampDur = (d?: number) => Math.max(1, Math.min(8, Math.round((d ?? 4) * 10) / 10));

/** Replaces the project's storyboard with these shots and lays out the rough cut with placeholders. */
export const createStoryboard = async (projectId: string, shots: ShotInput[], by = "storyboard") => {
  if (!shots.length || shots.length > 40) throw new Error("A storyboard has 1–40 shots");
  const db = await getDb();
  await db.delete(tables.shots).where(eq(tables.shots.projectId, projectId));
  const rows = shots.map((s, idx) => ({
    id: newId("shot"),
    projectId,
    idx,
    title: (s.title ?? `Shot ${idx + 1}`).slice(0, 80),
    prompt: s.prompt.slice(0, 2000),
    dialogue: (s.dialogue ?? "").slice(0, 1000),
    durationSec: clampDur(s.durationSec),
    aspect: s.aspect ?? "16:9",
    cameraPreset: s.cameraPreset ?? null,
    vfxPreset: s.vfxPreset ?? null,
    entityIds: s.entityIds ?? [],
    preference: s.preference ?? "balanced",
    imageModel: s.imageModel ?? null,
    videoModel: s.videoModel ?? null,
    meta: { rev: 1, stillOnly: !!s.stillOnly },
  }));
  await db.insert(tables.shots).values(rows);
  await buildRoughCut(projectId, rows, by);
  return listShots(projectId);
};

export const updateShot = async (id: string, patch: Partial<ShotInput> & { approved?: boolean }) => {
  const s = await getShot(id);
  if (!s) throw new Error("Shot not found");
  const set: Partial<typeof tables.shots.$inferInsert> = { updatedAt: new Date() };
  if (patch.title !== undefined) set.title = patch.title.slice(0, 80);
  if (patch.prompt !== undefined) set.prompt = patch.prompt.slice(0, 2000);
  if (patch.dialogue !== undefined) set.dialogue = patch.dialogue.slice(0, 1000);
  if (patch.durationSec !== undefined) set.durationSec = clampDur(patch.durationSec);
  if (patch.cameraPreset !== undefined) set.cameraPreset = patch.cameraPreset;
  if (patch.vfxPreset !== undefined) set.vfxPreset = patch.vfxPreset;
  if (patch.entityIds !== undefined) set.entityIds = patch.entityIds;
  if (patch.preference !== undefined) set.preference = patch.preference;
  if (patch.imageModel !== undefined) set.imageModel = patch.imageModel;
  if (patch.videoModel !== undefined) set.videoModel = patch.videoModel;
  if (patch.approved !== undefined) set.approved = patch.approved;
  if (patch.stillOnly !== undefined) set.meta = { ...s.meta, stillOnly: patch.stillOnly };
  await (await getDb()).update(tables.shots).set(set).where(eq(tables.shots.id, id));
  return getShot(id);
};

const setShot = async (id: string, set: Partial<typeof tables.shots.$inferInsert>) =>
  (await getDb()).update(tables.shots).set({ ...set, updatedAt: new Date() }).where(eq(tables.shots.id, id));

const loadEntities = async (ids: string[], workspaceId: string) => (await Promise.all(ids.map((id) => getEntity(id, workspaceId)))).filter(Boolean) as Entity[];

/** Cost of one shot (key frame + motion) with the models the router would pick now. */
export const estimateShot = async (s: Pick<Shot, "durationSec" | "aspect" | "preference" | "imageModel" | "videoModel" | "entityIds" | "meta">, opts: { variants?: number; part?: "full" | "keyframe" | "video" } = {}) => {
  const models = await activeModels();
  const health = await modelHealth();
  const part = opts.part ?? "full";
  const pref = (s.preference as Preference) ?? "balanced";
  const hasRefs = s.entityIds.length > 0;
  const img = route(models, { kind: "image", mode: hasRefs ? "ref-id" : "t2i", aspect: s.aspect, preference: pref, pinned: s.imageModel ?? undefined, needs: { characterRef: hasRefs } }, health).candidates[0];
  const vid = s.meta?.stillOnly ? undefined : route(models, { kind: "video", mode: "i2v", durationSec: s.durationSec, aspect: s.aspect, preference: pref, pinned: s.videoModel ?? undefined }, health).candidates[0];
  const kf = img ? creditsFor(img.model, { count: 1 }) * (opts.variants ?? 1) : 0;
  const mv = vid ? creditsFor(vid.model, { durationSec: s.durationSec }) : 0;
  const credits = part === "keyframe" ? kf : part === "video" ? mv : kf + mv;
  return { credits, imageModel: img?.model.id ?? null, videoModel: vid?.model.id ?? null, etaSec: (img?.etaSec ?? 0) + (vid?.etaSec ?? 0) };
};

export const estimateStoryboard = async (projectId: string) => {
  const shots = await listShots(projectId);
  const per = await Promise.all(shots.map(async (s) => ({ id: s.id, ...(await estimateShot(s)) })));
  return { total: per.reduce((a, b) => a + b.credits, 0), shots: per };
};

export type ShotRunOptions = {
  workspaceId: string;
  approval: Approval;
  agent?: string;
  part?: "full" | "keyframe" | "video";
  /** Variants ×N: N different key frames (seeds); the shot keeps its current key frame until one is picked. */
  variants?: number;
  concurrency?: number;
  deps?: GenerateDeps;
  /** Skip the face check (tests). */
  faceCheck?: boolean;
};

const keyframePrompt = (s: Shot, ctxText: string, withRef: boolean) =>
  withRef
    ? `Keep the exact same person/product from the reference image (same face, hair, outfit, colours). New scene: ${s.prompt}. ${ctxText ? `(${ctxText})` : ""} Cinematic film still.`
    : `${s.prompt}${ctxText ? `. ${ctxText}` : ""}. Cinematic film still, high detail.`;

/** Generates one shot: key frame (with the character/product reference when there is one), then motion from it. */
export const generateShot = async (shotId: string, o: ShotRunOptions): Promise<{ ok: boolean; shot: Shot; error?: string; results: GenerateResult[] }> => {
  const s0 = await getShot(shotId);
  if (!s0) throw new Error("Shot not found");
  const part = o.part ?? "full";
  const entities = await loadEntities(s0.entityIds, o.workspaceId);
  for (const e of entities) {
    if (!e.personBased) continue;
    const c = await checkEntityConsent(e.id, o.workspaceId);
    if (!c.ok) {
      await setShot(shotId, { status: "failed", error: c.reason });
      return { ok: false, shot: (await getShot(shotId))!, error: c.reason, results: [] };
    }
  }
  const ctx = entityContext(entities);
  const rev = (s0.meta.rev ?? 1) + (part === "full" && s0.keyframeAssetId ? 1 : 0);
  await setShot(shotId, { status: "generating", error: null, meta: { ...s0.meta, rev } });
  const results: GenerateResult[] = [];
  const db = await getDb();
  const assetById = async (id: string) => (await db.select().from(tables.assets).where(eq(tables.assets.id, id)))[0];
  let cost = 0;
  let keyframe = s0.keyframeAssetId ? await assetById(s0.keyframeAssetId) : undefined;
  const common = { workspaceId: o.workspaceId, projectId: s0.projectId, agent: o.agent ?? "storyboard", approval: o.approval, shotId: s0.id, preference: s0.preference as Preference };
  const run = (fn: () => Promise<GenerateResult>) => withSlot(o.workspaceId, o.concurrency ?? 2, fn);
  const fail = async (error: string) => {
    await setShot(shotId, { status: keyframe ? "ready" : "failed", error, costCredits: s0.costCredits + cost });
    return { ok: false, shot: (await getShot(shotId))!, error, results };
  };

  // 1. Key frame(s)
  if (part !== "video" || !keyframe) {
    const withRef = ctx.refImages.length > 0;
    const prompt = keyframePrompt(s0, ctx.text, withRef);
    const n = Math.max(1, Math.min(4, o.variants ?? 1));
    const runs = await Promise.all(
      Array.from({ length: n }, (_, i) =>
        run(() =>
          generate(
            {
              ...common,
              request: { kind: "image", mode: withRef ? "ref-id" : "t2i", prompt, aspect: s0.aspect, refImages: withRef ? ctx.refImages : undefined, seed: n > 1 ? 1000 * rev + i : undefined },
              pinnedModel: s0.imageModel ?? undefined,
              style: entities.some((e) => e.type === "character") ? "faces" : entities.some((e) => e.type === "product") ? "product" : "realism",
              idempotencyKey: `shot:${s0.id}:r${rev}:kf${n > 1 ? `:v${i}` : ""}`,
              provenance: { entities: s0.entityIds, variant: n > 1 ? i + 1 : undefined, part: "keyframe" },
            },
            o.deps,
          ),
        ),
      ),
    );
    results.push(...runs);
    const okRuns = runs.filter((r): r is Extract<GenerateResult, { ok: true }> => r.ok);
    cost += okRuns.reduce((a, r) => a + r.costCredits, 0);
    if (!okRuns.length) return fail((runs[0] as Extract<GenerateResult, { ok: false }>).reason);
    if (n > 1) {
      // Variants: keep them for the user to pick; the first one becomes the key frame if there is none yet.
      await setShot(shotId, { variants: [...okRuns.map((r) => r.asset.id)], ...(keyframe ? {} : { keyframeAssetId: okRuns[0]!.asset.id }), status: "ready", costCredits: s0.costCredits + cost, meta: { ...s0.meta, rev, keyframePrompt: prompt, imageModelUsed: okRuns[0]!.model.id } });
      if (!keyframe) await swapIn(s0.projectId, s0, { src: `asset:${okRuns[0]!.asset.path}`, kind: "image" });
      return { ok: true, shot: (await getShot(shotId))!, results };
    }
    keyframe = await assetById(okRuns[0]!.asset.id);
    await setShot(shotId, { keyframeAssetId: keyframe!.id, clipAssetId: null, meta: { ...s0.meta, rev, keyframePrompt: prompt, imageModelUsed: okRuns[0]!.model.id } });
    // Face consistency QC against the character's front reference.
    const character = entities.find((e) => e.type === "character" && e.refs.some((r) => ["front", "three_quarter"].includes(r.view)));
    if (character && o.faceCheck !== false) {
      const ref = character.refs.find((r) => r.view === "front") ?? character.refs.find((r) => r.view === "three_quarter")!;
      const f = await faceSimilarity(join(libraryDir(o.workspaceId), ref.path), join(assetsDir(s0.projectId), keyframe!.path));
      const sh = (await getShot(shotId))!;
      await setShot(shotId, { meta: { ...sh.meta, face: { score: f.score, same: f.same, detail: f.detail, entityId: character.id } } });
      await updateEntity(character.id, o.workspaceId, { meta: { faceChecks: [...(character.meta.faceChecks ?? []).slice(-49), { at: new Date().toISOString(), assetId: keyframe!.id, score: f.score, same: f.same }] } });
    }
  }

  // 2. Motion from the key frame
  const sNow = (await getShot(shotId))!;
  if (part === "keyframe" || sNow.meta.stillOnly) {
    await setShot(shotId, { status: "ready", costCredits: s0.costCredits + cost });
    await swapIn(s0.projectId, sNow, { src: `asset:${keyframe!.path}`, kind: "image" });
    return { ok: true, shot: (await getShot(shotId))!, results };
  }
  const v = await run(() =>
    generate(
      {
        ...common,
        request: { kind: "video", mode: "i2v", prompt: sNow.prompt, aspect: sNow.aspect, durationSec: sNow.durationSec, image: `asset:${keyframe!.path}` },
        pinnedModel: sNow.videoModel ?? undefined,
        style: "motion",
        cameraPreset: sNow.cameraPreset,
        vfxPreset: sNow.vfxPreset,
        // The motion settings are part of the key: a changed camera move / duration / prompt makes a new clip,
        // while a plain retry of the same settings still never submits twice.
        idempotencyKey: `shot:${s0.id}:r${sNow.meta.rev ?? rev}:vid:${keyframe!.id}:${createHash("sha1").update(JSON.stringify([sNow.cameraPreset, sNow.vfxPreset, sNow.durationSec, sNow.prompt, sNow.dialogue, sNow.videoModel, sNow.preference])).digest("hex").slice(0, 10)}`,
        provenance: { entities: sNow.entityIds, part: "video", keyframeAssetId: keyframe!.id },
      },
      o.deps,
    ),
  );
  results.push(v);
  if (!v.ok) {
    // Keep the still in the cut so the rough cut stays watchable.
    await swapIn(s0.projectId, sNow, { src: `asset:${keyframe!.path}`, kind: "image" });
    return fail(`Motion failed: ${v.reason}`);
  }
  cost += v.costCredits;
  await setShot(shotId, { clipAssetId: v.asset.id, status: "ready", error: null, costCredits: s0.costCredits + cost, meta: { ...sNow.meta, videoModelUsed: v.model.id } });
  await swapIn(s0.projectId, sNow, { src: `asset:${v.asset.path}`, kind: "video" });
  return { ok: true, shot: (await getShot(shotId))!, results };
};

/** Generates every not-yet-ready shot in parallel (up to the workspace limit) and swaps clips into the rough cut. */
export const generateStoryboard = async (projectId: string, o: ShotRunOptions & { onlyIds?: string[] }) => {
  const db = await getDb();
  const [project] = await db.select().from(tables.projects).where(eq(tables.projects.id, projectId));
  const [ws] = project ? await db.select().from(tables.workspaces).where(eq(tables.workspaces.id, project.workspaceId)) : [];
  const shots = (await listShots(projectId)).filter((s) => (o.onlyIds ? o.onlyIds.includes(s.id) : s.status !== "ready" || !s.clipAssetId));
  const concurrency = o.concurrency ?? ws?.maxConcurrency ?? 2;
  const out = await Promise.all(shots.map((s) => generateShot(s.id, { ...o, concurrency })));
  const face = out.map((r) => r.shot.meta.face).filter((f): f is NonNullable<ShotMeta["face"]> => !!f);
  return {
    shots: out.map((r) => ({ id: r.shot.id, idx: r.shot.idx, ok: r.ok, error: r.error, cost: r.shot.costCredits, face: r.shot.meta.face?.score ?? null })),
    faceConsistency: face.length ? { measured: face.filter((f) => f.score !== null).length, passed: face.filter((f) => (f.score ?? -1) >= FACE_THRESHOLD).length, threshold: FACE_THRESHOLD } : null,
  };
};

/** The user picks one of the variants as the shot's key frame (the old clip no longer matches, so it is cleared). */
export const pickVariant = async (shotId: string, assetId: string) => {
  const s = await getShot(shotId);
  if (!s) throw new Error("Shot not found");
  if (!s.variants.includes(assetId)) throw new Error("Not a variant of this shot");
  await setShot(shotId, { keyframeAssetId: assetId, clipAssetId: null });
  const [a] = await (await getDb()).select().from(tables.assets).where(inArray(tables.assets.id, [assetId]));
  if (a) await swapIn(s.projectId, s, { src: `asset:${a.path}`, kind: "image" });
  return getShot(shotId);
};
