import { guardProject } from "@/lib/server/guard";
import { denoiseAsset, derive, getAsset, silences } from "@/lib/server/media";

/**
 * Asset derivatives and jobs:
 *   POST proxy | filmstrip | peaks   → makes it once, returns asset meta
 *   POST silences {minSec?}          → [{startSec,endSec}] in source time
 *   POST denoise {strength?}         → new asset (clean copy)
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string; aid: string; action: string }> }) {
  const { id, aid, action } = await params;
  const g = await guardProject(id, "spend");
  if (g.error) return g.error;
  const a = await getAsset(id, aid);
  if (!a) return Response.json({ error: "Not found" }, { status: 404 });
  const body = (await req.json().catch(() => ({}))) as { minSec?: number; strength?: string };
  try {
    switch (action) {
      case "proxy":
      case "filmstrip":
      case "peaks":
        return Response.json({ meta: await derive(id, a, action) });
      case "silences": {
        const minSec = Math.min(5, Math.max(0.2, Number(body.minSec ?? 0.7)));
        return Response.json({ minSec, ranges: await silences(id, a, minSec) });
      }
      case "denoise": {
        const strength = (["light", "medium", "strong"] as const).find((s) => s === body.strength) ?? "medium";
        return Response.json({ asset: await denoiseAsset(id, a, strength) });
      }
      default:
        return Response.json({ error: "Unknown action" }, { status: 404 });
    }
  } catch (e) {
    return Response.json({ error: (e as Error).message.slice(0, 500) }, { status: 422 });
  }
}
