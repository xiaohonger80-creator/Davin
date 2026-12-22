import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { and, desc, eq, getDb, history, newId, storageDir, tables } from "@kvaos/db";
import type { CompositionDoc } from "@kvaos/shared";

/** Project storage used by the agent (same layout as the web app: storage/projects/<id>/…). */
export const projectRoot = (projectId: string) => {
  if (!/^[A-Za-z0-9_-]+$/.test(projectId)) throw new Error("Invalid project id");
  return join(storageDir(), "projects", projectId);
};
export const layersDir = (projectId: string) => join(projectRoot(projectId), "layers");
export const assetsDir = (projectId: string) => join(projectRoot(projectId), "assets");

/** The composition being edited (the history head, which undo/redo move). */
export const latestComposition = async (projectId: string) => {
  const row = await history.headComposition(await getDb(), projectId);
  return row ? { version: row.version, doc: row.doc as CompositionDoc } : null;
};

export const saveComposition = async (projectId: string, doc: CompositionDoc, createdBy: string, summary = "", diff?: unknown) => {
  const { version } = await history.saveVersion(await getDb(), projectId, doc as unknown as Record<string, unknown>, { createdBy, summary, diff });
  return { version };
};

export const LAYER_NAME = /^[A-Z][A-Za-z0-9]{1,40}$/;

export const writeLayer = async (projectId: string, name: string, code: string) => {
  const dir = layersDir(projectId);
  await mkdir(dir, { recursive: true });
  const componentPath = `layers/${name}.tsx`;
  // Keep the version the user last accepted, so the Studio can show Davin's change as a diff (accept / reject).
  const prevFile = join(dir, ".prev", `${name}.tsx`);
  const before = await readFile(join(dir, `${name}.tsx`), "utf8").catch(() => null);
  if (before !== null && before !== code && !(await readFile(prevFile, "utf8").then(() => true, () => false))) {
    await mkdir(join(dir, ".prev"), { recursive: true });
    await writeFile(prevFile, before, "utf8");
  }
  await writeFile(join(dir, `${name}.tsx`), code, "utf8");
  const codeHash = createHash("sha256").update(code).digest("hex");
  const db = await getDb();
  const [existing] = await db
    .select()
    .from(tables.layers)
    .where(and(eq(tables.layers.projectId, projectId), eq(tables.layers.componentPath, componentPath)));
  if (existing) await db.update(tables.layers).set({ codeHash, updatedAt: new Date() }).where(eq(tables.layers.id, existing.id));
  else await db.insert(tables.layers).values({ id: newId("lyr"), projectId, componentPath, codeHash });
  return { componentPath, codeHash };
};

export const readLayer = async (projectId: string, componentPath: string) => {
  const m = /^layers\/([A-Z][A-Za-z0-9]{1,40})\.tsx$/.exec(componentPath);
  if (!m) throw new Error(`Code layers must be layers/<Name>.tsx (got ${componentPath})`);
  return readFile(join(layersDir(projectId), `${m[1]}.tsx`), "utf8");
};

export const listLayers = async (projectId: string) =>
  (await readdir(layersDir(projectId)).catch(() => [] as string[])).filter((f) => f.endsWith(".tsx")).map((f) => `layers/${f}`);

export const listAssetPaths = async (projectId: string) =>
  (await (await getDb()).select({ path: tables.assets.path, kind: tables.assets.kind, meta: tables.assets.meta }).from(tables.assets).where(eq(tables.assets.projectId, projectId)));
