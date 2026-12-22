import { exportEvidence, listClaims, listSources } from "@kvaos/agent";
import { guardProject } from "@/lib/server/guard";

export const dynamic = "force-dynamic";

/** GET → sources + claims as JSON. GET ?export → the Evidence Pack ZIP. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await guardProject(id);
  if (g.error) return g.error;
  if (new URL(req.url).searchParams.has("export")) {
    const zip = await exportEvidence(id);
    return new Response(new Uint8Array(zip), {
      headers: { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="evidence_${id}.zip"` },
    });
  }
  return Response.json({ sources: await listSources(id), claims: await listClaims(id) });
}
