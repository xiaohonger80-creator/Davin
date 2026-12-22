import { deliveryFile, verifySignedPath } from "@kvaos/agent";
import { fileResponse } from "@/lib/server/files";

export const dynamic = "force-dynamic";

/** Delivery file download through a signed, expiring link (works without a session, e.g. for a client or an editor). */
export async function GET(req: Request, { params }: { params: Promise<{ did: string; name: string }> }) {
  const { did, name } = await params;
  const url = new URL(req.url);
  const path = `/api/d/${did}/${encodeURIComponent(name)}`;
  if (!verifySignedPath(path, url.searchParams.get("exp"), url.searchParams.get("sig"))) return new Response("This link is invalid or has expired.", { status: 403 });
  const f = await deliveryFile(did, name);
  if (!f) return new Response("Not found", { status: 404 });
  return fileResponse(f.path, req.headers.get("range"), url.searchParams.has("inline") ? undefined : name);
}
