import { and, desc, eq, isNull, max } from "drizzle-orm";
import type { PgliteDatabase } from "drizzle-orm/pglite";
import * as schema from "./schema";

/**
 * Composition history: every edit is a new version that remembers its parent. `projects.head_version` points at
 * the version being edited. Undo moves the head to the parent; redo moves it to the newest child; a new edit after
 * an undo branches from the head (the undone versions stay in history and can be restored).
 */
type DB = PgliteDatabase<typeof schema>;
const { compositions: C, projects: P } = schema;

export type Version = { version: number; doc: unknown; createdBy: string; summary: string; parentVersion: number | null; snapshotName: string | null; createdAt: Date; diff: unknown };

const headVersionOf = async (db: DB, projectId: string): Promise<number | null> => {
  const [p] = await db.select({ head: P.headVersion }).from(P).where(eq(P.id, projectId));
  if (p?.head) return p.head;
  const [m] = await db.select({ v: max(C.version) }).from(C).where(eq(C.projectId, projectId));
  return m?.v ?? null;
};

export const headComposition = async (db: DB, projectId: string): Promise<Version | null> => {
  const head = await headVersionOf(db, projectId);
  if (head === null) return null;
  const [row] = await db.select().from(C).where(and(eq(C.projectId, projectId), eq(C.version, head)));
  return (row as Version | undefined) ?? null;
};

export const saveVersion = async (
  db: DB,
  projectId: string,
  doc: Record<string, unknown>,
  opts: { createdBy?: string; summary?: string; diff?: unknown; parentVersion?: number | null } = {},
): Promise<{ version: number; doc: Record<string, unknown> }> => {
  const head = opts.parentVersion !== undefined ? opts.parentVersion : await headVersionOf(db, projectId);
  const [m] = await db.select({ v: max(C.version) }).from(C).where(eq(C.projectId, projectId));
  const version = (m?.v ?? 0) + 1;
  const stored = { ...doc, version };
  await db.insert(C).values({ projectId, version, doc: stored, createdBy: opts.createdBy ?? "user", summary: opts.summary ?? "", diff: opts.diff ?? null, parentVersion: head });
  await db.update(P).set({ headVersion: version, updatedAt: new Date() }).where(eq(P.id, projectId));
  return { version, doc: stored };
};

const setHead = async (db: DB, projectId: string, version: number) => {
  await db.update(P).set({ headVersion: version, updatedAt: new Date() }).where(eq(P.id, projectId));
  const [row] = await db.select().from(C).where(and(eq(C.projectId, projectId), eq(C.version, version)));
  return row as Version;
};

/** Version the head would move to on redo: the newest child of the head. */
const redoTarget = async (db: DB, projectId: string, head: number) => {
  const [child] = await db.select({ v: C.version }).from(C).where(and(eq(C.projectId, projectId), eq(C.parentVersion, head))).orderBy(desc(C.version)).limit(1);
  return child?.v ?? null;
};

export const undo = async (db: DB, projectId: string): Promise<Version | null> => {
  const cur = await headComposition(db, projectId);
  if (!cur?.parentVersion) return null;
  return setHead(db, projectId, cur.parentVersion);
};

export const redo = async (db: DB, projectId: string): Promise<Version | null> => {
  const head = await headVersionOf(db, projectId);
  if (head === null) return null;
  const next = await redoTarget(db, projectId, head);
  return next === null ? null : setHead(db, projectId, next);
};

export const historyState = async (db: DB, projectId: string) => {
  const cur = await headComposition(db, projectId);
  if (!cur) return { head: null, canUndo: false, canRedo: false };
  return { head: cur.version, canUndo: Boolean(cur.parentVersion), canRedo: (await redoTarget(db, projectId, cur.version)) !== null };
};

export const listHistory = async (db: DB, projectId: string, limit = 100) => {
  const head = await headVersionOf(db, projectId);
  const rows = await db
    .select({ version: C.version, parentVersion: C.parentVersion, createdBy: C.createdBy, summary: C.summary, snapshotName: C.snapshotName, createdAt: C.createdAt })
    .from(C)
    .where(eq(C.projectId, projectId))
    .orderBy(desc(C.version))
    .limit(limit);
  // Versions on the path from the head back to the first version are "current"; others were undone (a branch).
  const parent = new Map(rows.map((r) => [r.version, r.parentVersion]));
  const onPath = new Set<number>();
  for (let v: number | null | undefined = head; v; v = parent.get(v)) onPath.add(v);
  return rows.map((r) => ({ ...r, isHead: r.version === head, onPath: onPath.has(r.version) }));
};

/** Restore an old version: saved as a new version on top of the head, so it can be undone too. */
export const restoreVersion = async (db: DB, projectId: string, version: number, createdBy = "user") => {
  const [row] = await db.select().from(C).where(and(eq(C.projectId, projectId), eq(C.version, version)));
  if (!row) return null;
  return saveVersion(db, projectId, row.doc as Record<string, unknown>, { createdBy, summary: `Restored v${version}${row.snapshotName ? ` "${row.snapshotName}"` : ""}` });
};

export const nameSnapshot = async (db: DB, projectId: string, version: number, name: string | null) => {
  await db.update(C).set({ snapshotName: name }).where(and(eq(C.projectId, projectId), eq(C.version, version)));
};

export const firstVersions = async (db: DB, projectId: string) =>
  db.select({ version: C.version }).from(C).where(and(eq(C.projectId, projectId), isNull(C.parentVersion)));
