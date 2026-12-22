import { guardProject } from "@/lib/server/guard";
import { approveAndContinue } from "@/lib/server/davin";

/** The only way a plan becomes approved: the signed-in user clicks Approve in the app. */
export async function POST(_: Request, { params }: { params: Promise<{ id: string; planId: string }> }) {
  const { id, planId } = await params;
  const g = await guardProject(id, "spend");
  if (g.error) return g.error;
  try {
    await approveAndContinue(id, planId);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 409 });
  }
  return Response.json({ ok: true });
}
