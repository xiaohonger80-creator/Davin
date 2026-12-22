import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { and, desc, eq, getDb, newId, storageDir, tables } from "@kvaos/db";
import { checkConsent, type GuardDecision } from "@kvaos/shared";
import { libraryDir } from "./service";

export const ENTITY_TYPES = ["character", "product", "location", "voice", "style"] as const;
export type EntityType = (typeof ENTITY_TYPES)[number];
export const REF_VIEWS = ["front", "side", "three_quarter", "full_body", "outfit", "product", "logo", "detail", "location", "style", "voice", "other"] as const;
export type RefView = (typeof REF_VIEWS)[number];

export type EntityRef = { path: string; view: RefView; mime: string; bytes: number; addedAt: string };
export type EntityMeta = {
  outfit?: string;
  styleLock?: string;
  palette?: string[];
  /** Face similarity of generated shots vs. the front reference (QC history). */
  faceChecks?: { at: string; assetId: string; score: number | null; same: boolean | null }[];
  voice?: { provider?: string; style?: string; referenceRef?: string; cloneStatus?: "ready" | "none" };
};

export type Entity = typeof tables.entities.$inferSelect & { refs: EntityRef[]; meta: EntityMeta };

const run = (cmd: string, args: string[]) =>
  new Promise<string>((ok, fail) => execFile(cmd, args, { maxBuffer: 10e6 }, (err, out, errOut) => (err ? fail(new Error(String(errOut).slice(-200) || err.message)) : ok(String(out)))));

const sniffKind = (buf: Buffer): { ext: string; mime: string; kind: "image" | "audio" | "video" } | null => {
  const h = buf.subarray(0, 16);
  if (h[0] === 0x89 && h.toString("ascii", 1, 4) === "PNG") return { ext: "png", mime: "image/png", kind: "image" };
  if (h[0] === 0xff && h[1] === 0xd8) return { ext: "jpg", mime: "image/jpeg", kind: "image" };
  if (h.toString("ascii", 0, 4) === "RIFF" && h.toString("ascii", 8, 12) === "WEBP") return { ext: "webp", mime: "image/webp", kind: "image" };
  if (h.toString("ascii", 0, 4) === "RIFF" && h.toString("ascii", 8, 12) === "WAVE") return { ext: "wav", mime: "audio/wav", kind: "audio" };
  if (h.toString("ascii", 0, 3) === "ID3" || (h[0] === 0xff && (h[1]! & 0xe0) === 0xe0)) return { ext: "mp3", mime: "audio/mpeg", kind: "audio" };
  if (h.toString("ascii", 0, 4) === "OggS") return { ext: "ogg", mime: "audio/ogg", kind: "audio" };
  if (h.toString("ascii", 4, 8) === "ftyp") {
    const brand = h.toString("ascii", 8, 12);
    return /M4A|m4a/.test(brand) ? { ext: "m4a", mime: "audio/mp4", kind: "audio" } : { ext: "mp4", mime: "video/mp4", kind: "video" };
  }
  if (h[0] === 0x1a && h[1] === 0x45 && h[2] === 0xdf && h[3] === 0xa3) return { ext: "webm", mime: "video/webm", kind: "video" };
  return null;
};

const MAX_REF_BYTES = 25e6;

export const createEntity = async (a: { workspaceId: string; projectId?: string | null; type: EntityType; name: string; description?: string; meta?: EntityMeta; personBased?: boolean }) => {
  if (!ENTITY_TYPES.includes(a.type)) throw new Error(`Unknown entity type ${a.type}`);
  const name = a.name.trim().slice(0, 80);
  if (!name) throw new Error("A name is required");
  const id = newId("ent");
  await (await getDb()).insert(tables.entities).values({
    id,
    workspaceId: a.workspaceId,
    projectId: a.projectId ?? null,
    type: a.type,
    name,
    description: (a.description ?? "").slice(0, 2000),
    meta: a.meta ?? {},
    // A voice is always someone's voice; characters/products are fictional unless the user says it is a real person.
    personBased: a.type === "voice" ? true : !!a.personBased,
  });
  return (await getEntity(id))!;
};

export const getEntity = async (id: string, workspaceId?: string): Promise<Entity | null> => {
  const conds = [eq(tables.entities.id, id)];
  if (workspaceId) conds.push(eq(tables.entities.workspaceId, workspaceId));
  const [row] = await (await getDb()).select().from(tables.entities).where(and(...conds));
  return (row as Entity) ?? null;
};

export const listEntities = async (workspaceId: string, type?: EntityType) => {
  const conds = [eq(tables.entities.workspaceId, workspaceId)];
  if (type) conds.push(eq(tables.entities.type, type));
  return (await (await getDb()).select().from(tables.entities).where(and(...conds)).orderBy(desc(tables.entities.updatedAt))) as Entity[];
};

export const updateEntity = async (id: string, workspaceId: string, patch: { name?: string; description?: string; meta?: EntityMeta; personBased?: boolean }) => {
  const e = await getEntity(id, workspaceId);
  if (!e) throw new Error("Entity not found");
  await (await getDb())
    .update(tables.entities)
    .set({
      ...(patch.name !== undefined ? { name: patch.name.trim().slice(0, 80) || e.name } : {}),
      ...(patch.description !== undefined ? { description: patch.description.slice(0, 2000) } : {}),
      ...(patch.meta ? { meta: { ...e.meta, ...patch.meta } } : {}),
      ...(patch.personBased !== undefined && e.type !== "voice" ? { personBased: patch.personBased } : {}),
      updatedAt: new Date(),
    })
    .where(eq(tables.entities.id, id));
  return getEntity(id);
};

export const deleteEntity = async (id: string, workspaceId: string) =>
  (await getDb()).delete(tables.entities).where(and(eq(tables.entities.id, id), eq(tables.entities.workspaceId, workspaceId)));

/** Adds a reference file (image; audio for voices) to the entity's pack under the workspace library. */
export const addEntityRef = async (a: { entityId: string; workspaceId: string; buf: Buffer; view: RefView }) => {
  const e = await getEntity(a.entityId, a.workspaceId);
  if (!e) throw new Error("Entity not found");
  if (a.buf.length > MAX_REF_BYTES) throw new Error("File too large (max 25 MB)");
  const k = sniffKind(a.buf);
  if (!k) throw new Error("Unsupported file. Use PNG, JPG or WebP images (WAV/MP3/M4A for voices).");
  if (e.type === "voice" ? k.kind !== "audio" : k.kind !== "image") throw new Error(e.type === "voice" ? "A voice pack takes audio files" : "This pack takes images");
  const dir = join(libraryDir(a.workspaceId), e.id);
  await mkdir(dir, { recursive: true });
  const n = e.refs.filter((r) => r.view === a.view).length + 1;
  const file = `${a.view}-${n}-${Date.now().toString(36)}.${k.ext}`;
  await writeFile(join(dir, file), a.buf);
  const ref: EntityRef = { path: `${e.id}/${file}`, view: REF_VIEWS.includes(a.view) ? a.view : "other", mime: k.mime, bytes: a.buf.length, addedAt: new Date().toISOString() };
  await (await getDb()).update(tables.entities).set({ refs: [...e.refs, ref], updatedAt: new Date() }).where(eq(tables.entities.id, e.id));
  return ref;
};

export const removeEntityRef = async (entityId: string, workspaceId: string, path: string) => {
  const e = await getEntity(entityId, workspaceId);
  if (!e) throw new Error("Entity not found");
  await (await getDb()).update(tables.entities).set({ refs: e.refs.filter((r) => r.path !== path), updatedAt: new Date() }).where(eq(tables.entities.id, e.id));
};

/* ------------------------------------------------------------------ */
/* Consent                                                             */
/* ------------------------------------------------------------------ */

export const CONSENT_STATEMENT_KM =
  "ខ្ញុំជាមនុស្សនៅក្នុងការថតនេះ (ឬមានសិទ្ធិស្របច្បាប់តំណាងគាត់)។ ខ្ញុំយល់ព្រមឱ្យប្រើមុខ និង/ឬសំឡេងរបស់ខ្ញុំ ដើម្បីបង្កើតវីដេអូដោយ AI ក្នុងគម្រោងរបស់ workspace នេះ ហើយខ្ញុំអាចដកការយល់ព្រមវិញពេលណាក៏បាន។";
export const CONSENT_STATEMENT_EN =
  "I am the person in this recording (or legally entitled to act for them). I agree that my face and/or voice may be used to generate AI video in this workspace's projects, and I can withdraw this consent at any time.";

/**
 * A consent record = an uploaded recording (audio/video, ≥ 3 s) of the person agreeing + the ticked statement.
 * It is linked to the person-based entity.
 */
export const recordConsent = async (a: { workspaceId: string; entityId: string; subjectName: string; recording: Buffer; statementAccepted: boolean; userId?: string; scope?: ("face" | "voice")[] }) => {
  if (!a.statementAccepted) throw new Error("Tick the consent statement first.");
  if (!a.subjectName.trim()) throw new Error("Enter the person's name.");
  const e = await getEntity(a.entityId, a.workspaceId);
  if (!e) throw new Error("Entity not found");
  const k = sniffKind(a.recording);
  if (!k || (k.kind !== "audio" && k.kind !== "video")) throw new Error("The consent recording must be audio or video (WAV, MP3, M4A, OGG, MP4, WebM).");
  if (a.recording.length > 100e6) throw new Error("Recording too large (max 100 MB)");
  const id = newId("cns");
  const dir = join(storageDir(), "workspaces", a.workspaceId, "consent");
  await mkdir(dir, { recursive: true });
  const file = join(dir, `${id}.${k.ext}`);
  await writeFile(file, a.recording);
  const dur = Number((await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]).catch(() => "0")).trim());
  if (!(dur >= 3)) throw new Error("The consent recording must be at least 3 seconds long.");
  const db = await getDb();
  await db.insert(tables.consents).values({
    id,
    workspaceId: a.workspaceId,
    entityId: e.id,
    subjectName: a.subjectName.trim().slice(0, 120),
    recordingPath: `consent/${id}.${k.ext}`,
    recordingSha256: createHash("sha256").update(a.recording).digest("hex"),
    statement: `${CONSENT_STATEMENT_KM}\n${CONSENT_STATEMENT_EN}`,
    scope: a.scope ?? ["face", "voice"],
    givenByUserId: a.userId ?? null,
  });
  await db.update(tables.entities).set({ consentId: id, personBased: true, updatedAt: new Date() }).where(eq(tables.entities.id, e.id));
  return { id, durationSec: dur };
};

export const revokeConsent = async (consentId: string, workspaceId: string) => {
  await (await getDb())
    .update(tables.consents)
    .set({ revokedAt: new Date() })
    .where(and(eq(tables.consents.id, consentId), eq(tables.consents.workspaceId, workspaceId)));
};

/** `check_consent`: true/false with the record id (or the reason). */
export const checkEntityConsent = async (entityId: string, workspaceId: string): Promise<{ ok: boolean; consentId: string | null; reason?: string; personBased: boolean }> => {
  const e = await getEntity(entityId, workspaceId);
  if (!e) return { ok: false, consentId: null, reason: "Entity not found", personBased: false };
  let consent: { id: string; revokedAt: Date | null } | null = null;
  if (e.consentId) {
    const [c] = await (await getDb()).select().from(tables.consents).where(eq(tables.consents.id, e.consentId));
    if (c) consent = { id: c.id, revokedAt: c.revokedAt };
  }
  const d: GuardDecision = checkConsent({ personBased: e.personBased, consent });
  return d.allow ? { ok: true, consentId: consent?.id ?? null, personBased: e.personBased } : { ok: false, consentId: consent?.id ?? null, reason: d.reason, personBased: e.personBased };
};

/** Voice clone: refused without consent; with consent the voice's reference recording becomes usable. */
export const createVoiceClone = async (entityId: string, workspaceId: string) => {
  const e = await getEntity(entityId, workspaceId);
  if (!e) throw new Error("Entity not found");
  if (e.type !== "voice") throw new Error("Only a voice entity can be cloned");
  const c = await checkEntityConsent(entityId, workspaceId);
  if (!c.ok) return { ok: false as const, reason: c.reason ?? "Consent required" };
  const ref = e.refs.find((r) => r.view === "voice");
  if (!ref) return { ok: false as const, reason: "Upload a clean 5–30 s reference recording of the voice first." };
  await updateEntity(entityId, workspaceId, { meta: { voice: { ...e.meta.voice, referenceRef: ref.path, cloneStatus: "ready" } } });
  return { ok: true as const, consentId: c.consentId, referenceRef: ref.path };
};

/** Text + reference images a shot gets from its entities (character/product/location/style). */
export const entityContext = (list: Entity[]) => {
  const refImages: string[] = [];
  const texts: string[] = [];
  for (const e of list) {
    const pick = (views: RefView[]) => views.map((v) => e.refs.find((r) => r.view === v)).find(Boolean);
    if (e.type === "character") {
      const r = pick(["front", "three_quarter", "side", "full_body"]);
      if (r) refImages.push(`library:${r.path}`);
      texts.push(`${e.name}: ${[e.description, e.meta.outfit && `wearing ${e.meta.outfit}`].filter(Boolean).join(", ")}`);
    } else if (e.type === "product") {
      const r = pick(["product", "detail", "logo"]);
      if (r) refImages.push(`library:${r.path}`);
      texts.push(`the product ${e.name}${e.description ? ` (${e.description})` : ""}`);
    } else if (e.type === "location") {
      const r = pick(["location", "other"]);
      if (r && refImages.length === 0) refImages.push(`library:${r.path}`);
      texts.push(`location: ${e.name}${e.description ? `, ${e.description}` : ""}`);
    } else if (e.type === "style") {
      texts.push(`style: ${[e.description, e.meta.styleLock].filter(Boolean).join(", ")}`);
    }
  }
  return { refImages, text: texts.filter(Boolean).join("; ") };
};
