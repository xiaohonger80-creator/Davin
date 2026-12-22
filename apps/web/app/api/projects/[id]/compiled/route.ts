import { readFile } from "node:fs/promises";
import type { CompositionDoc } from "@kvaos/shared";
import { compileProjectLayers } from "@kvaos/worker/compile";
import { guardProject } from "@/lib/server/guard";
import { insideDir, projectDir } from "@/lib/server/paths";
import { latestComposition } from "@/lib/server/projects";

/**
 * Compiles the project's code layers (layers/*.tsx) for the browser Player,
 * after the same Layer Code Rules check the renderer uses.
 */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await guardProject(id);
  if (g.error) return g.error;
  const c = await latestComposition(id);
  const doc = c?.doc as CompositionDoc | undefined;
  const components = doc?.tracks.flatMap((t) => t.layers.map((l) => l.component ?? "")).filter(Boolean) ?? [];
  const base = projectDir(id);
  const { compiled, errors } = await compileProjectLayers(components, async (p) => {
    const file = insideDir(base, p);
    if (!file || !p.startsWith("layers/") || !p.endsWith(".tsx")) throw new Error(`Code layers must be layers/*.tsx (got ${p})`);
    return readFile(file, "utf8").catch(() => {
      throw new Error(`Missing file ${p}`);
    });
  }).catch((e: Error) => ({ compiled: {}, errors: { "(project)": [{ line: 0, column: 0, message: e.message, rule: null }] } }));
  return Response.json({ compiled, errors });
}
