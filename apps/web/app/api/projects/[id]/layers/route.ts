import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { compileProjectLayers } from "@kvaos/worker/compile";
import { guardProject } from "@/lib/server/guard";
import { projectDir } from "@/lib/server/paths";

/**
 * Code layer files for the Studio Code tab: GET/PUT/DELETE ?path=layers/<Name>.tsx
 * GET returns the file and, when Davin changed it since the user last accepted, `prev` (the accepted version).
 * PUT saves and runs the Layer Code Rules + compile check; errors come back with line/column for inline markers.
 * The file is saved even with errors: the Player keeps showing the last version that compiled.
 * DELETE ?path=…&prev  accepts Davin's change (forgets `prev`).
 */
const NAME = /^layers\/([A-Z][A-Za-z0-9]{1,40})\.tsx$/;

const paths = (id: string, p: string | null) => {
  const m = p ? NAME.exec(p) : null;
  if (!m) return null;
  const dir = join(projectDir(id), "layers");
  return { dir, file: join(dir, `${m[1]}.tsx`), prev: join(dir, ".prev", `${m[1]}.tsx`), rel: p! };
};

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await guardProject(id);
  if (g.error) return g.error;
  const p = paths(id, new URL(req.url).searchParams.get("path"));
  if (!p) return Response.json({ error: "path must be layers/<Name>.tsx" }, { status: 400 });
  const content = await readFile(p.file, "utf8").catch(() => null);
  if (content === null) return Response.json({ error: "Not found" }, { status: 404 });
  const prev = await readFile(p.prev, "utf8").catch(() => null);
  return Response.json({ path: p.rel, content, prev });
}

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await guardProject(id, "edit");
  if (g.error) return g.error;
  const p = paths(id, new URL(req.url).searchParams.get("path"));
  if (!p) return Response.json({ error: "path must be layers/<Name>.tsx" }, { status: 400 });
  const code = await req.text();
  if (code.length > 200_000) return Response.json({ error: "Too large" }, { status: 413 });
  await mkdir(p.dir, { recursive: true });
  await writeFile(p.file, code, "utf8");
  await rm(p.prev, { force: true }); // the user saved: this is now the accepted version
  const { compiled, errors } = await compileProjectLayers([p.rel], async () => code);
  return Response.json({ ok: !errors[p.rel]?.length, errors: errors[p.rel] ?? [], compiled: compiled[p.rel] ?? null });
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await guardProject(id, "edit");
  if (g.error) return g.error;
  const u = new URL(req.url);
  const p = paths(id, u.searchParams.get("path"));
  if (!p || !u.searchParams.has("prev")) return Response.json({ error: "Only ?prev (accept change) is supported" }, { status: 400 });
  await rm(p.prev, { force: true });
  return Response.json({ ok: true });
}
