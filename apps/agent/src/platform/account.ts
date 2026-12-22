import { existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { zipSync, strToU8 } from "fflate";
import { and, eq, inArray, isNotNull, lte, sql, storageDir, tables, type DB } from "@kvaos/db";
import { audit } from "./audit";

/**
 * Data export and account deletion (master prompt §20.10).
 * - Export: one zip with the account, workspaces, projects (every composition version), comments, credits ledger,
 *   invoices, Evidence data, and the project files (assets, renders, evidence packs). Large media stays out when
 *   it would exceed `maxBytes`; the manifest lists what was left out.
 * - Delete: the request signs the person out everywhere and starts a 30-day grace period (they can cancel by
 *   signing in and choosing "keep my account"). `purgeDeleted` then removes the user and the workspaces they
 *   own alone, including files. Ledger and audit rows of a purged workspace are removed only by this job.
 */
export const DELETE_GRACE_DAYS = 30;

const walk = (dir: string, out: string[] = []) => {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const s = statSync(p);
    if (s.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
};

export const exportAccount = async (db: DB, userId: string, opts: { maxBytes?: number } = {}) => {
  const maxBytes = opts.maxBytes ?? 1.5 * 1024 ** 3;
  const [user] = await db.select().from(tables.users).where(eq(tables.users.id, userId));
  if (!user) throw new Error("No such user");
  const memberships = await db.select().from(tables.workspaceMembers).where(eq(tables.workspaceMembers.userId, userId));
  const wsIds = memberships.filter((m) => ["owner", "admin"].includes(m.role)).map((m) => m.workspaceId);
  const files: Record<string, Uint8Array> = {};
  const skipped: string[] = [];
  let total = 0;
  const json = (name: string, v: unknown) => (files[name] = strToU8(JSON.stringify(v, null, 2)));
  const { passwordHash: _p, totpSecret: _t, ...safeUser } = user;
  json("account.json", { user: safeUser, memberships });
  for (const ws of wsIds) {
    const [w] = await db.select().from(tables.workspaces).where(eq(tables.workspaces.id, ws));
    const projects = await db.select().from(tables.projects).where(eq(tables.projects.workspaceId, ws));
    const pIds = projects.map((p) => p.id);
    json(`workspaces/${ws}/workspace.json`, {
      workspace: w,
      ledger: await db.select().from(tables.creditsLedger).where(eq(tables.creditsLedger.workspaceId, ws)),
      invoices: await db.select().from(tables.invoices).where(eq(tables.invoices.workspaceId, ws)),
      memories: await db.select().from(tables.memories).where(eq(tables.memories.workspaceId, ws)),
      entities: await db.select().from(tables.entities).where(eq(tables.entities.workspaceId, ws)),
    });
    for (const p of projects) {
      json(`workspaces/${ws}/projects/${p.id}/project.json`, {
        project: p,
        compositions: await db.select().from(tables.compositions).where(eq(tables.compositions.projectId, p.id)),
        comments: await db.select().from(tables.comments).where(eq(tables.comments.projectId, p.id)),
        sources: await db.select().from(tables.sources).where(eq(tables.sources.projectId, p.id)),
        claims: await db.select().from(tables.claims).where(eq(tables.claims.projectId, p.id)),
        renders: await db.select().from(tables.renders).where(eq(tables.renders.projectId, p.id)),
      });
    }
    if (pIds.length) {
      for (const p of pIds) {
        const root = join(storageDir(), "projects", p);
        for (const f of walk(root)) {
          const rel = relative(root, f).replace(/\\/g, "/");
          if (rel.startsWith("jobs/") || rel.includes("/.proxy/") || rel.startsWith(".cache")) continue;
          const size = statSync(f).size;
          if (total + size > maxBytes) {
            skipped.push(`${p}/${rel}`);
            continue;
          }
          total += size;
          files[`workspaces/${ws}/projects/${p}/files/${rel}`] = readFileSync(f);
        }
      }
    }
  }
  json("manifest.json", { exportedAt: new Date().toISOString(), userId, workspaces: wsIds, bytes: total, skipped, note: "Files over the size limit were left out; ask support for a full export." });
  await audit(db, { actorId: userId, actorEmail: user.email, action: "account.export", targetType: "user", targetId: userId, detail: { workspaces: wsIds.length, bytes: total, skipped: skipped.length } });
  return Buffer.from(zipSync(files, { level: 0 }));
};

export const requestDeletion = async (db: DB, userId: string) => {
  const [user] = await db.select().from(tables.users).where(eq(tables.users.id, userId));
  if (!user) throw new Error("No such user");
  await db.update(tables.users).set({ deleteRequestedAt: new Date() }).where(eq(tables.users.id, userId));
  await db.delete(tables.sessions).where(eq(tables.sessions.userId, userId));
  await audit(db, { actorId: userId, actorEmail: user.email, action: "account.delete_requested", targetType: "user", targetId: userId, detail: { purgeAfterDays: DELETE_GRACE_DAYS } });
  return { purgeAfter: new Date(Date.now() + DELETE_GRACE_DAYS * 86400_000) };
};

export const cancelDeletion = async (db: DB, userId: string) => {
  await db.update(tables.users).set({ deleteRequestedAt: null }).where(eq(tables.users.id, userId));
  await audit(db, { actorId: userId, action: "account.delete_cancelled", targetType: "user", targetId: userId });
};

/** Run daily (cron). Returns what was removed. */
export const purgeDeleted = async (db: DB, now = new Date()) => {
  const cutoff = new Date(now.getTime() - DELETE_GRACE_DAYS * 86400_000);
  const due = await db.select().from(tables.users).where(and(isNotNull(tables.users.deleteRequestedAt), lte(tables.users.deleteRequestedAt, cutoff)));
  const removed: Array<{ userId: string; workspaces: string[] }> = [];
  for (const u of due) {
    const owned = await db.select().from(tables.workspaceMembers).where(and(eq(tables.workspaceMembers.userId, u.id), eq(tables.workspaceMembers.role, "owner")));
    const soleOwned: string[] = [];
    for (const m of owned) {
      const others = await db.select().from(tables.workspaceMembers).where(and(eq(tables.workspaceMembers.workspaceId, m.workspaceId), eq(tables.workspaceMembers.role, "owner")));
      if (others.length <= 1) soleOwned.push(m.workspaceId);
    }
    const projectIds = soleOwned.length ? (await db.select({ id: tables.projects.id }).from(tables.projects).where(inArray(tables.projects.workspaceId, soleOwned))).map((p) => p.id) : [];
    await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL kvaos.purge = 'on'`);
      if (soleOwned.length) await tx.delete(tables.workspaces).where(inArray(tables.workspaces.id, soleOwned));
      await tx.delete(tables.users).where(eq(tables.users.id, u.id));
      await tx.update(tables.auditLog).set({ actorEmail: null }).where(eq(tables.auditLog.actorId, u.id));
    });
    for (const p of projectIds) rmSync(join(storageDir(), "projects", p), { recursive: true, force: true });
    for (const w of soleOwned) rmSync(join(storageDir(), "library", w), { recursive: true, force: true });
    // The audit row keeps only ids, no personal data.
    await audit(db, { action: "account.purged", targetType: "user", targetId: u.id, detail: { workspaces: soleOwned.length, projects: projectIds.length } });
    removed.push({ userId: u.id, workspaces: soleOwned });
  }
  return removed;
};
