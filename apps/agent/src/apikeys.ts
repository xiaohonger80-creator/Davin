import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, getDb, isNull, newId, tables } from "@kvaos/db";

/** Workspace API keys for the MCP server. The key is shown once; only its SHA-256 is stored. */

const hash = (key: string) => createHash("sha256").update(key).digest("hex");

export const createApiKey = async (workspaceId: string, name: string, createdBy?: string) => {
  const key = `kvaos_${randomBytes(24).toString("base64url")}`;
  const id = newId("key");
  const prefix = key.slice(0, 12);
  await (await getDb()).insert(tables.apiKeys).values({ id, workspaceId, name: name.slice(0, 60) || "MCP", prefix, hash: hash(key), createdBy });
  return { id, name, prefix, key };
};

export const verifyApiKey = async (key: string | null | undefined) => {
  if (!key || !/^kvaos_[A-Za-z0-9_-]{20,64}$/.test(key)) return null;
  const db = await getDb();
  const [k] = await db.select().from(tables.apiKeys).where(and(eq(tables.apiKeys.hash, hash(key)), isNull(tables.apiKeys.revokedAt)));
  if (!k) return null;
  await db.update(tables.apiKeys).set({ lastUsedAt: new Date() }).where(eq(tables.apiKeys.id, k.id));
  return { keyId: k.id, workspaceId: k.workspaceId, name: k.name };
};

export const listApiKeys = async (workspaceId: string) =>
  (await (await getDb()).select().from(tables.apiKeys).where(eq(tables.apiKeys.workspaceId, workspaceId)).orderBy(desc(tables.apiKeys.createdAt))).map(({ hash: _h, ...k }) => k);

export const revokeApiKey = async (workspaceId: string, id: string) =>
  (await getDb()).update(tables.apiKeys).set({ revokedAt: new Date() }).where(and(eq(tables.apiKeys.id, id), eq(tables.apiKeys.workspaceId, workspaceId)));
