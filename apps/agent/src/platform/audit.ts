import { desc, newId, tables, type DB } from "@kvaos/db";

/**
 * Audit log: every admin action and every money movement. Rows are append-only (a database trigger refuses
 * UPDATE and DELETE), and there is no API to change them.
 */
export type AuditEntry = {
  actorId?: string | null;
  actorEmail?: string | null;
  action: string;
  targetType?: string;
  targetId?: string;
  workspaceId?: string | null;
  detail?: Record<string, unknown>;
  ip?: string | null;
};

type Q = Pick<DB, "insert">;

export const audit = async (db: Q, e: AuditEntry) => {
  const id = newId("aud");
  await db.insert(tables.auditLog).values({
    id,
    actorId: e.actorId ?? null,
    actorEmail: e.actorEmail ?? null,
    action: e.action,
    targetType: e.targetType ?? null,
    targetId: e.targetId ?? null,
    workspaceId: e.workspaceId ?? null,
    detail: e.detail ?? {},
    ip: e.ip ?? null,
  });
  return id;
};

export const listAudit = (db: DB, limit = 200) => db.select().from(tables.auditLog).orderBy(desc(tables.auditLog.createdAt)).limit(limit);
