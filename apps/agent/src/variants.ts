import { and, asc, eq, getDb, history, newId, tables } from "@kvaos/db";
import type { CompositionDoc } from "@kvaos/shared";

/**
 * Variants (Phase 5): sibling compositions of one project. They share the project's assets (no copies) and each
 * keeps its own head in the version history, so every variant has its own undo. The active variant is the one
 * the Studio edits (projects.head_version).
 */

export type Variant = { id: string; name: string; headVersion: number; note: string; active: boolean; createdAt: Date };

const V = tables.variants;

const projectHead = async (projectId: string) => (await history.headComposition(await getDb(), projectId))?.version ?? null;

/** The variant list; the first call adopts the current composition as variant "A". The active one follows the head. */
export const listVariants = async (projectId: string): Promise<Variant[]> => {
  const db = await getDb();
  let rows = await db.select().from(V).where(eq(V.projectId, projectId)).orderBy(asc(V.createdAt));
  const head = await projectHead(projectId);
  if (!rows.length) {
    if (head === null) return [];
    await db.insert(V).values({ id: newId("var"), projectId, name: "A", headVersion: head, active: true });
    rows = await db.select().from(V).where(eq(V.projectId, projectId));
  }
  const active = rows.find((r) => r.active) ?? rows[0]!;
  if (head !== null && active.headVersion !== head) {
    await db.update(V).set({ headVersion: head, updatedAt: new Date() }).where(eq(V.id, active.id));
    active.headVersion = head;
  }
  return rows.map((r) => ({ id: r.id, name: r.name, headVersion: r.id === active.id ? active.headVersion : r.headVersion, note: r.note, active: r.id === active.id, createdAt: r.createdAt }));
};

const nextName = (names: string[]) => {
  for (let i = 0; i < 26; i++) {
    const n = String.fromCharCode(65 + i);
    if (!names.includes(n)) return n;
  }
  return `V${names.length + 1}`;
};

/**
 * New variant from the active one (or from `doc`), saved as a new version branching off the current head.
 * It becomes the active variant.
 */
export const createVariant = async (projectId: string, o: { name?: string; note?: string; doc?: CompositionDoc; createdBy?: string } = {}) => {
  const db = await getDb();
  const list = await listVariants(projectId);
  const base = await history.headComposition(db, projectId);
  if (!base) throw new Error("Project has no composition");
  const doc = (o.doc ?? base.doc) as Record<string, unknown>;
  const name = o.name ?? nextName(list.map((v) => v.name));
  const saved = await history.saveVersion(db, projectId, doc, { createdBy: o.createdBy ?? "davin", summary: `Variant ${name}${o.note ? `: ${o.note}` : ""}`, parentVersion: base.version });
  await db.update(V).set({ active: false }).where(eq(V.projectId, projectId));
  const id = newId("var");
  await db.insert(V).values({ id, projectId, name, headVersion: saved.version, note: o.note ?? "", active: true });
  return { id, name, version: saved.version };
};

/** Makes another variant the one being edited. */
export const switchVariant = async (projectId: string, variantId: string) => {
  const db = await getDb();
  await listVariants(projectId); // stores the current head on the active variant
  const [v] = await db.select().from(V).where(and(eq(V.projectId, projectId), eq(V.id, variantId)));
  if (!v) throw new Error("Unknown variant");
  await db.update(V).set({ active: false }).where(eq(V.projectId, projectId));
  await db.update(V).set({ active: true, updatedAt: new Date() }).where(eq(V.id, v.id));
  await db.update(tables.projects).set({ headVersion: v.headVersion, updatedAt: new Date() }).where(eq(tables.projects.id, projectId));
  return { id: v.id, name: v.name, version: v.headVersion };
};

export const renameVariant = async (projectId: string, variantId: string, patch: { name?: string; note?: string }) =>
  (await getDb()).update(V).set({ ...patch, updatedAt: new Date() }).where(and(eq(V.projectId, projectId), eq(V.id, variantId)));

export const deleteVariant = async (projectId: string, variantId: string) => {
  const list = await listVariants(projectId);
  const v = list.find((x) => x.id === variantId);
  if (!v) throw new Error("Unknown variant");
  if (list.length === 1) throw new Error("A project keeps at least one variant");
  if (v.active) await switchVariant(projectId, list.find((x) => x.id !== variantId)!.id);
  // History versions stay (they can be restored); only the variant entry goes.
  await (await getDb()).delete(V).where(eq(V.id, variantId));
};

export const variantDoc = async (projectId: string, variantId: string): Promise<CompositionDoc | null> => {
  const v = (await listVariants(projectId)).find((x) => x.id === variantId);
  if (!v) return null;
  const [row] = await (await getDb()).select().from(tables.compositions).where(and(eq(tables.compositions.projectId, projectId), eq(tables.compositions.version, v.headVersion)));
  return (row?.doc as CompositionDoc | undefined) ?? null;
};

/** Facts that differ between variants, for a side-by-side table. */
export const compareVariants = async (projectId: string) => {
  const out = [];
  for (const v of await listVariants(projectId)) {
    const doc = await variantDoc(projectId, v.id);
    if (!doc) continue;
    const layers = doc.tracks.flatMap((t) => t.layers);
    const texts = layers
      .filter((l) => l.type === "text")
      .sort((a, b) => a.startSec - b.startSec)
      .map((l) => String((l.props as { text?: unknown } | undefined)?.text ?? ""))
      .filter(Boolean);
    out.push({
      id: v.id,
      name: v.name,
      active: v.active,
      version: v.headVersion,
      note: v.note,
      durationSec: doc.durationSec,
      aspect: `${doc.width}×${doc.height}`,
      shots: layers.filter((l) => l.type === "video" || l.type === "image").length,
      hook: texts[0] ?? null,
      cta: texts.length > 1 ? texts[texts.length - 1] : null,
      music: doc.audio.filter((a) => a.kind === "music").flatMap((a) => a.clips.map((c) => c.src)),
    });
  }
  return out;
};
