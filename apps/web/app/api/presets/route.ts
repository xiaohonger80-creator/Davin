import { loadPresets } from "@kvaos/adapters";
import { guardUser } from "@/lib/server/gen";

export async function GET() {
  const g = await guardUser();
  if (g.error) return g.error;
  const { camera, vfx } = loadPresets();
  const slim = (p: (typeof camera)[number]) => ({ id: p.id, kind: p.kind, category: p.category, km: p.label_km, en: p.label_en, intent: p.intent, preview: p.preview });
  return Response.json({ camera: camera.map(slim), vfx: vfx.map(slim) }, { headers: { "Cache-Control": "private, max-age=300" } });
}