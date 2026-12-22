import { execFile } from "node:child_process";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { copyFile, readFile, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { zipSync, strToU8 } from "fflate";
import { and, desc, eq, getDb, newId, storageDir, tables } from "@kvaos/db";
import { captionCues, toSrt, toVtt, type CompositionDoc } from "@kvaos/shared";
import { projectRoot } from "../project";
import { exportEvidence, listSources } from "../research/evidence";
import { fileHash } from "./prepare";
import { bumpLesson } from "../lessons";

/**
 * Delivery package (Phase 6): the video (MP4/MOV), SRT + VTT, a cover (frame or uploaded image), project.zip
 * (composition, code layers, asset list with provenance), the Evidence Pack when the video cites sources, and
 * SHA256SUMS. Files are downloaded through signed, expiring links.
 */

const run = (cmd: string, args: string[]) =>
  new Promise<string>((ok, fail) => execFile(cmd, args, { maxBuffer: 50e6 }, (e, out, err) => (e ? fail(new Error(`${cmd}: ${String(err).slice(-400) || e.message}`)) : ok(String(out)))));

export const deliveryDir = (projectId: string, deliveryId: string) => join(projectRoot(projectId), "deliveries", deliveryId);
const rendersDir = (projectId: string) => join(projectRoot(projectId), "renders");

export type DeliveryFile = { name: string; kind: "video" | "subtitles" | "cover" | "project" | "evidence" | "checksums"; bytes: number; sha256?: string };

const slug = (s: string) => s.replace(/[^\p{L}\p{M}\p{N}_-]+/gu, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "video";

/** Frame at `atSec` as a JPEG cover (scaled to at most 1920 px on the long edge). */
export const extractCover = async (video: string, atSec: number, out: string) => {
  const grab = (t: number) => run("ffmpeg", ["-y", "-v", "error", "-ss", String(Math.max(0, t)), "-i", video, "-frames:v", "1", "-vf", "scale='if(gt(iw,ih),min(1920,iw),-2)':'if(gt(iw,ih),-2,min(1920,ih))'", "-q:v", "3", out]);
  // A time at or past the end gives no frame: fall back to the first frame.
  await grab(atSec).catch(() => grab(0));
};

export const buildDelivery = async (projectId: string, renderId: string, o: { coverAtSec?: number; coverImage?: string } = {}) => {
  const db = await getDb();
  const [render] = await db.select().from(tables.renders).where(and(eq(tables.renders.id, renderId), eq(tables.renders.projectId, projectId)));
  if (!render || render.status !== "done" || !render.outputPath) throw new Error("The render is not finished.");
  const [project] = await db.select().from(tables.projects).where(eq(tables.projects.id, projectId));
  const [comp] = await db.select().from(tables.compositions).where(and(eq(tables.compositions.projectId, projectId), eq(tables.compositions.version, render.compositionVersion)));
  const doc = comp?.doc as CompositionDoc | undefined;
  if (!doc) throw new Error("The rendered composition version is missing.");
  const id = newId("dlv");
  const dir = deliveryDir(projectId, id);
  mkdirSync(dir, { recursive: true });
  const base = slug(project?.title ?? "video");
  const files: DeliveryFile[] = [];
  const add = async (name: string, kind: DeliveryFile["kind"]) => files.push({ name, kind, bytes: (await stat(join(dir, name))).size });

  // 1. Video
  const ext = render.outputPath.split(".").pop() ?? "mp4";
  const video = `${base}_${render.tier}.${ext}`;
  await copyFile(join(rendersDir(projectId), render.outputPath), join(dir, video));
  await add(video, "video");

  // 2. Subtitles
  const cues = captionCues(doc);
  if (cues.length) {
    writeFileSync(join(dir, `${base}.srt`), toSrt(cues));
    writeFileSync(join(dir, `${base}.vtt`), toVtt(cues));
    await add(`${base}.srt`, "subtitles");
    await add(`${base}.vtt`, "subtitles");
  }

  // 3. Cover: an uploaded image (editable cover) or a frame (default: the hook at 1 s, or a third in).
  const cover = "cover.jpg";
  if (o.coverImage && existsSync(o.coverImage)) await run("ffmpeg", ["-y", "-v", "error", "-i", o.coverImage, "-q:v", "3", join(dir, cover)]);
  else await extractCover(join(dir, video), o.coverAtSec ?? Math.min(1, doc.durationSec / 3), join(dir, cover));
  await add(cover, "cover");

  // 4. project.zip: composition at the rendered version, code layers, asset list with provenance.
  const assets = await db.select().from(tables.assets).where(eq(tables.assets.projectId, projectId));
  const zip: Record<string, Uint8Array> = {
    "composition.json": strToU8(JSON.stringify(doc, null, 2)),
    "assets.json": strToU8(JSON.stringify(assets.map((a) => ({ path: a.path, kind: a.kind, mime: a.mime, bytes: a.sizeBytes, originalName: a.originalName, provenance: a.provenance ?? undefined })), null, 2)),
    "README.txt": strToU8(`Project: ${project?.title ?? projectId}\nComposition version: ${render.compositionVersion}\nRender: ${render.tier} ${render.id}\nOpen composition.json in Davin; layers/ holds the code layers.\n`),
  };
  const layerFiles = new Set(doc.tracks.flatMap((t) => t.layers.map((l) => l.component).filter(Boolean) as string[]));
  for (const f of layerFiles) {
    const p = join(projectRoot(projectId), f);
    if (existsSync(p)) zip[f.replace(/\\/g, "/")] = readFileSync(p);
  }
  writeFileSync(join(dir, "project.zip"), zipSync(zip));
  await add("project.zip", "project");

  // 5. Evidence Pack, when the video cites downloaded sources.
  if ((await listSources(projectId)).length) {
    writeFileSync(join(dir, "evidence_pack.zip"), await exportEvidence(projectId));
    await add("evidence_pack.zip", "evidence");
  }

  // 6. Checksums
  for (const f of files) f.sha256 = await fileHash(join(dir, f.name));
  writeFileSync(join(dir, "SHA256SUMS"), files.map((f) => `${f.sha256}  ${f.name}`).join("\n") + "\n");
  await add("SHA256SUMS", "checksums");

  await db.insert(tables.deliveries).values({ id, projectId, renderId, files });
  await bumpLesson(projectId, { delivered: true }); // a delivered video counts as a success for Davin's lessons
  return { id, files };
};

export const listDeliveries = async (projectId: string) =>
  (await getDb()).select().from(tables.deliveries).where(eq(tables.deliveries.projectId, projectId)).orderBy(desc(tables.deliveries.createdAt));

/* ---------------- signed links ---------------- */

let secret: Buffer | null = null;
/** HMAC key: KVAOS_SIGNING_SECRET, else a random key kept in the storage folder (created once). */
export const signingSecret = () => {
  if (secret) return secret;
  if (process.env.KVAOS_SIGNING_SECRET && process.env.KVAOS_SIGNING_SECRET.length >= 32) return (secret = Buffer.from(process.env.KVAOS_SIGNING_SECRET));
  const f = join(storageDir(), ".signing-secret");
  if (!existsSync(f)) {
    mkdirSync(join(f, ".."), { recursive: true });
    writeFileSync(f, randomBytes(32).toString("hex"), { mode: 0o600 });
  }
  return (secret = Buffer.from(readFileSync(f, "utf8").trim()));
};

const mac = (payload: string) => createHmac("sha256", signingSecret()).update(payload).digest("base64url");

/** Query string for a download link valid for `ttlSec` (default 24 h). */
export const signPath = (path: string, ttlSec = 86_400, now = Date.now()) => {
  const exp = Math.floor(now / 1000) + ttlSec;
  return `exp=${exp}&sig=${mac(`${path}:${exp}`)}`;
};

export const verifySignedPath = (path: string, exp: string | null, sig: string | null, now = Date.now()) => {
  if (!exp || !sig || !/^\d+$/.test(exp) || Number(exp) < now / 1000) return false;
  const a = Buffer.from(mac(`${path}:${exp}`));
  const b = Buffer.from(sig);
  return a.length === b.length && timingSafeEqual(a, b);
};

/** Absolute file of a delivery, only for a name listed in that delivery (no path tricks). */
export const deliveryFile = async (deliveryId: string, name: string) => {
  const [d] = await (await getDb()).select().from(tables.deliveries).where(eq(tables.deliveries.id, deliveryId));
  if (!d) return null;
  const f = (d.files as DeliveryFile[]).find((x) => x.name === name);
  if (!f || basename(name) !== name) return null;
  return { path: join(deliveryDir(d.projectId, d.id), name), file: f, projectId: d.projectId };
};

/* ---------------- shares (watch page, review link) ---------------- */

export const newToken = () => randomBytes(18).toString("base64url");

export const createShare = async (projectId: string, kind: "watch" | "review", o: { renderId?: string; by?: string; ttlDays?: number } = {}) => {
  const db = await getDb();
  let renderId = o.renderId;
  if (!renderId) {
    const [r] = await db.select().from(tables.renders).where(and(eq(tables.renders.projectId, projectId), eq(tables.renders.status, "done"))).orderBy(desc(tables.renders.createdAt)).limit(1);
    renderId = r?.id;
  }
  if (!renderId) throw new Error("Render the video first.");
  const id = newToken();
  await db.insert(tables.shares).values({ id, projectId, renderId, kind, createdBy: o.by, expiresAt: o.ttlDays ? new Date(Date.now() + o.ttlDays * 86_400_000) : null });
  return { id, kind, renderId, url: kind === "watch" ? `/v/${id}` : `/review/${id}` };
};

/** A share that is enabled, not expired, with its render. */
export const openShare = async (id: string, kind?: "watch" | "review") => {
  if (!/^[A-Za-z0-9_-]{16,40}$/.test(id)) return null;
  const db = await getDb();
  const [s] = await db.select().from(tables.shares).where(eq(tables.shares.id, id));
  if (!s || !s.enabled || (kind && s.kind !== kind) || (s.expiresAt && s.expiresAt.getTime() < Date.now())) return null;
  const [render] = s.renderId ? await db.select().from(tables.renders).where(eq(tables.renders.id, s.renderId)) : [];
  const [project] = await db.select().from(tables.projects).where(eq(tables.projects.id, s.projectId));
  if (!render || render.status !== "done" || !project) return null;
  // Taken down by moderation: no public access, even if someone turns the link back on.
  if ((render.meta as { takenDown?: boolean } | null)?.takenDown) return null;
  return { share: s, render, project, file: join(rendersDir(s.projectId), render.outputPath!) };
};

export const setShareEnabled = async (projectId: string, id: string, enabled: boolean) =>
  (await getDb()).update(tables.shares).set({ enabled }).where(and(eq(tables.shares.id, id), eq(tables.shares.projectId, projectId)));

export const listShares = async (projectId: string) => (await getDb()).select().from(tables.shares).where(eq(tables.shares.projectId, projectId)).orderBy(desc(tables.shares.createdAt));

/** Review comment at an exact frame (the render's fps). */
export const addReviewComment = async (shareId: string, c: { name: string; atSec: number; text: string }) => {
  const o = await openShare(shareId, "review");
  if (!o) throw new Error("This review link is not active.");
  const fps = (o.render.probe as { video?: { fps?: number } } | null)?.video?.fps ?? 30;
  // The frame whose time span contains atSec (the review page sends the middle of the frame on screen).
  const frame = Math.max(0, Math.floor(c.atSec * fps + 1e-6));
  const id = newId("cmt");
  await (await getDb()).insert(tables.comments).values({ id, projectId: o.project.id, author: c.name.slice(0, 60) || "Reviewer", atSec: frame / fps, frame, text: c.text.slice(0, 2000), shareId });
  return { id, frame, atSec: frame / fps, projectId: o.project.id, workspaceId: o.project.workspaceId };
};

export const addReviewDecision = async (shareId: string, d: { decision: "approve" | "changes"; name: string; note?: string }) => {
  const o = await openShare(shareId, "review");
  if (!o) throw new Error("This review link is not active.");
  const id = newId("rvd");
  await (await getDb()).insert(tables.reviewDecisions).values({ id, shareId, decision: d.decision, name: d.name.slice(0, 60), note: (d.note ?? "").slice(0, 2000) });
  return { id, projectId: o.project.id, workspaceId: o.project.workspaceId, title: o.project.title };
};

export const reviewState = async (shareId: string) => {
  const db = await getDb();
  const comments = await db.select().from(tables.comments).where(eq(tables.comments.shareId, shareId)).orderBy(tables.comments.atSec);
  const decisions = await db.select().from(tables.reviewDecisions).where(eq(tables.reviewDecisions.shareId, shareId)).orderBy(desc(tables.reviewDecisions.createdAt));
  return { comments: comments.map((c) => ({ id: c.id, author: c.author, atSec: c.atSec, frame: c.frame, text: c.text, resolved: c.resolved })), decisions };
};

export const sha256Text = (s: string) => createHash("sha256").update(s).digest("hex");
export { readFile };
