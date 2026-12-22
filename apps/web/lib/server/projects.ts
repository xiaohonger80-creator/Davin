import "server-only";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { makeDemoComposition, templateById, type CompositionDoc } from "@kvaos/shared";
import { history } from "@kvaos/db";
import { db, tables, eq, desc, newId } from "./db";
import { projectAssetsDir, REPO_ROOT, STORAGE_DIR } from "./paths";

/** The composition being edited: the history head (undo/redo move it). */
export const latestComposition = async (projectId: string) => history.headComposition(await db(), projectId);

export const saveComposition = async (projectId: string, doc: CompositionDoc, createdBy = "user", summary = "", diff?: unknown) =>
  history.saveVersion(await db(), projectId, doc as unknown as Record<string, unknown>, { createdBy, summary, diff });

const emptyComposition = (projectId: string, title: string): CompositionDoc => ({
  id: projectId,
  version: 1,
  title,
  width: 1920,
  height: 1080,
  fps: 30,
  durationSec: 10,
  background: "#0B1026",
  fonts: ["Kantumruy Pro", "Inter"],
  tracks: [
    {
      id: "bg",
      name: "Background",
      layers: [{ id: "L01_bg", name: "Background", type: "gradient", startSec: 0, durationSec: 10, props: { drift: true } }],
    },
    {
      id: "graphics",
      name: "Graphics",
      layers: [
        {
          id: "L02_title",
          name: "Title",
          type: "code",
          component: "builtin:GradientTitle",
          startSec: 0.3,
          durationSec: 9.5,
          box: { x: 160, y: 380, width: 1600, height: 260 },
          enter: { type: "slideUp", durationSec: 0.6 },
          props: { text: title, fontSize: 110 },
        },
      ],
    },
  ],
  audio: [],
});

/** Copies the generated demo media into the project and registers them as assets. */
const seedDemoAssets = async (projectId: string) => {
  const src = join(STORAGE_DIR, "assets", "demo");
  if (!existsSync(join(src, "clip.mp4"))) {
    // Generate the demo media once (FFmpeg) in a separate Node process.
    execFileSync(process.execPath, ["--import", "tsx", join(REPO_ROOT, "scripts", "make-demo-media.ts")], {
      cwd: REPO_ROOT,
      env: { ...process.env, KVAOS_STORAGE_DIR: STORAGE_DIR },
      stdio: "ignore",
    });
  }
  const dest = join(projectAssetsDir(projectId), "demo");
  mkdirSync(dest, { recursive: true });
  const d = await db();
  const files: Array<[string, string, string]> = [
    ["clip.mp4", "video", "video/mp4"],
    ["voice.wav", "audio", "audio/wav"],
    ["music.wav", "audio", "audio/wav"],
  ];
  for (const [name, kind, mime] of files) {
    if (!existsSync(join(src, name))) continue;
    copyFileSync(join(src, name), join(dest, name));
    await d.insert(tables.assets).values({
      id: newId("ast"),
      projectId,
      kind,
      path: `demo/${name}`,
      originalName: name,
      mime,
      sizeBytes: statSync(join(dest, name)).size,
      meta: {},
    });
  }
};

export const createProject = async (opts: { workspaceId: string; title: string; withDemo: boolean }) => {
  const d = await db();
  const id = newId("prj");
  await d.insert(tables.projects).values({ id, workspaceId: opts.workspaceId, title: opts.title });
  mkdirSync(projectAssetsDir(id), { recursive: true });
  if (opts.withDemo) {
    await seedDemoAssets(id);
    const demo = makeDemoComposition({ id, title: opts.title });
    demo.audio[0]!.clips[0]!.durationSec = 9.5; // known length enables ducking
    await saveComposition(id, demo, "seed");
  } else {
    await saveComposition(id, emptyComposition(id, opts.title), "seed");
  }
  return id;
};

/** A new project from a free template (gallery / onboarding). Unknown ids fall back to a blank project. */
export const createProjectFromTemplate = async (opts: { workspaceId: string; template: string; title?: string; brand?: string }) => {
  const t = templateById(opts.template);
  const title = (opts.title || "").trim() || t?.title.km || "គម្រោងថ្មី";
  const d = await db();
  const id = newId("prj");
  await d.insert(tables.projects).values({ id, workspaceId: opts.workspaceId, title });
  mkdirSync(projectAssetsDir(id), { recursive: true });
  const doc = t ? t.build({ id, title: opts.title?.trim() || undefined, brand: opts.brand?.trim() || undefined }) : emptyComposition(id, title);
  await saveComposition(id, doc, "seed", t ? `Template: ${t.title.en}` : "");
  return id;
};

export const listProjects = async (workspaceId: string) =>
  (await db())
    .select()
    .from(tables.projects)
    .where(eq(tables.projects.workspaceId, workspaceId))
    .orderBy(desc(tables.projects.updatedAt));
