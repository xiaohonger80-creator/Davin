import { db, tables, eq, desc } from "@/lib/server/db";
import { guardProject } from "@/lib/server/guard";
import { saveUpload } from "@/lib/server/uploads";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await guardProject(id);
  if (g.error) return g.error;
  const rows = await (await db()).select().from(tables.assets).where(eq(tables.assets.projectId, id)).orderBy(desc(tables.assets.createdAt));
  return Response.json({ assets: rows });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await guardProject(id, "edit");
  if (g.error) return g.error;
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return Response.json({ error: "No file" }, { status: 400 });
  const r = await saveUpload(id, file);
  if (!r.ok) return Response.json({ error: r.error }, { status: 422 });
  return Response.json({ asset: r.asset }, { status: 201 });
}
