import { checkEntityConsent, createVoiceClone, recordConsent, revokeConsent } from "@kvaos/agent";
import { guardUser } from "@/lib/server/gen";

type P = { params: Promise<{ entityId: string }> };
const MAX = 25 * 1024 * 1024;

export async function GET(_: Request, { params }: P) {
  const g = await guardUser();
  if (g.error) return g.error;
  return Response.json(await checkEntityConsent((await params).entityId, g.user.workspaceId));
}

/**
 * Record consent: multipart { recording (audio/video ≥ 3 s of the person reading the statement), subjectName,
 * statementAccepted: "true", scope?: "face,voice", clone?: "true" }.
 */
export async function POST(req: Request, { params }: P) {
  const g = await guardUser("edit");
  if (g.error) return g.error;
  const id = (await params).entityId;
  const form = await req.formData().catch(() => null);
  const rec = form?.get("recording");
  if (!(rec instanceof File)) return Response.json({ error: "Add the consent recording (audio or video)." }, { status: 400 });
  if (rec.size > MAX) return Response.json({ error: "Recording is over 25 MB" }, { status: 413 });
  const scope = String(form?.get("scope") ?? "face,voice").split(",").filter((s): s is "face" | "voice" => s === "face" || s === "voice");
  try {
    const consent = await recordConsent({
      workspaceId: g.user.workspaceId,
      entityId: id,
      subjectName: String(form?.get("subjectName") ?? ""),
      recording: Buffer.from(await rec.arrayBuffer()),
      statementAccepted: form?.get("statementAccepted") === "true",
      userId: g.user.id,
      scope,
    });
    const clone = form?.get("clone") === "true" ? await createVoiceClone(id, g.user.workspaceId) : null;
    return Response.json({ consent: { id: consent.id, durationSec: consent.durationSec }, clone });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
}

/** Revoke: { consentId }. */
export async function DELETE(req: Request, { params }: P) {
  const g = await guardUser("edit");
  if (g.error) return g.error;
  await params;
  const body = (await req.json().catch(() => null)) as { consentId?: string } | null;
  if (!body?.consentId) return Response.json({ error: "consentId required" }, { status: 400 });
  await revokeConsent(body.consentId, g.user.workspaceId);
  return Response.json({ ok: true });
}