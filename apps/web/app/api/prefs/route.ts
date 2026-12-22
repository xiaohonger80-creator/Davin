import { getCurrentUser } from "@/lib/server/auth";
import { and, db, eq, tables } from "@/lib/server/db";

/** Per-user editor preferences, e.g. GET/PUT /api/prefs?key=studio.layout */
const KEY = /^[a-z][a-z0-9_.-]{1,60}$/;

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const key = new URL(req.url).searchParams.get("key") ?? "";
  if (!KEY.test(key)) return Response.json({ error: "Bad key" }, { status: 400 });
  const [row] = await (await db()).select().from(tables.userPrefs).where(and(eq(tables.userPrefs.userId, user.id), eq(tables.userPrefs.key, key)));
  return Response.json({ value: row?.value ?? null });
}

export async function PUT(req: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });
  const key = new URL(req.url).searchParams.get("key") ?? "";
  if (!KEY.test(key)) return Response.json({ error: "Bad key" }, { status: 400 });
  const text = await req.text();
  if (text.length > 20_000) return Response.json({ error: "Too large" }, { status: 413 });
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return Response.json({ error: "Not JSON" }, { status: 400 });
  }
  await (await db())
    .insert(tables.userPrefs)
    .values({ userId: user.id, key, value: value as object })
    .onConflictDoUpdate({ target: [tables.userPrefs.userId, tables.userPrefs.key], set: { value: value as object, updatedAt: new Date() } });
  return Response.json({ ok: true });
}
