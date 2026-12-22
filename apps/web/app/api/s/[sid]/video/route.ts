import { openShare } from "@kvaos/agent";
import { fileResponse } from "@/lib/server/files";

export const dynamic = "force-dynamic";

/** Video of an enabled watch page or review link (no session needed; the unguessable id is the key). */
export async function GET(req: Request, { params }: { params: Promise<{ sid: string }> }) {
  const { sid } = await params;
  const o = await openShare(sid);
  if (!o) return new Response("Not found", { status: 404 });
  return fileResponse(o.file, req.headers.get("range"));
}
