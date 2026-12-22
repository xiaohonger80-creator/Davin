import { describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { sql } from "drizzle-orm";
import * as schema from "./schema";
import { migrationStatus, rollbackLast, runMigrations } from "./migrate";
import { withTenant } from "./index";
import * as ledger from "./ledger";

const seed = async (pg: PGlite) => {
  const db = drizzle(pg, { schema });
  await db.insert(schema.workspaces).values([{ id: "wA", name: "A" }, { id: "wB", name: "B" }]);
  await db.insert(schema.projects).values([
    { id: "pA", workspaceId: "wA", title: "A's project" },
    { id: "pB", workspaceId: "wB", title: "B's project" },
  ]);
  await ledger.grant(db, "wA", 100, "test");
  await ledger.grant(db, "wB", 200, "test");
  return db;
};

describe("migration 7 (launch)", () => {
  it("applies, rolls back and re-applies cleanly", async () => {
    const pg = new PGlite();
    await runMigrations(pg);
    expect((await migrationStatus(pg)).every((m) => m.applied)).toBe(true);
    // Roll back migration 9 (lessons), 8 (hardening), then 7 (launch), then re-apply all three.
    expect(await rollbackLast(pg)).toBe(9);
    const tablesLeft = await pg.query<{ table_name: string }>(`SELECT table_name FROM information_schema.tables WHERE table_name='lessons'`);
    expect(tablesLeft.rows).toHaveLength(0);
    expect(await rollbackLast(pg)).toBe(8);
    const userCols = await pg.query<{ column_name: string }>(`SELECT column_name FROM information_schema.columns WHERE table_name='users'`);
    expect(userCols.rows.map((r) => r.column_name)).not.toContain("locked_until");
    expect(await rollbackLast(pg)).toBe(7);
    const cols = await pg.query<{ column_name: string }>(`SELECT column_name FROM information_schema.columns WHERE table_name='workspaces'`);
    expect(cols.rows.map((r) => r.column_name)).not.toContain("plan");
    expect((await migrationStatus(pg)).find((m) => m.id === 7)!.applied).toBe(false);
    expect(await runMigrations(pg)).toEqual([7, 8, 9]);
    await pg.close();
  }, 60000);

  it("refuses UPDATE/DELETE on the ledger and audit log, except inside the purge job", async () => {
    const pg = new PGlite();
    await runMigrations(pg);
    await seed(pg);
    await expect(pg.query("UPDATE credits_ledger SET amount = 999")).rejects.toThrow(/append-only/);
    await expect(pg.query("DELETE FROM credits_ledger")).rejects.toThrow(/append-only/);
    await pg.query("INSERT INTO audit_log (id, action) VALUES ('a1', 'test')");
    await expect(pg.query("DELETE FROM audit_log")).rejects.toThrow(/append-only/);
    // The purge job (account deletion) may delete inside its own transaction.
    await pg.transaction(async (tx) => {
      await tx.query("SET LOCAL kvaos.purge = 'on'");
      await tx.query("DELETE FROM workspaces WHERE id = 'wB'");
    });
    expect((await pg.query("SELECT count(*)::int AS n FROM credits_ledger WHERE workspace_id='wB'")).rows).toEqual([{ n: 0 }]);
    // A plain workspace delete still fails, because the cascade would delete ledger rows.
    await expect(pg.query("DELETE FROM workspaces WHERE id = 'wA'")).rejects.toThrow(/append-only/);
    await pg.close();
  }, 60000);

  it("row-level security: the app role only sees its own workspace's rows", async () => {
    const pg = new PGlite();
    await runMigrations(pg);
    const db = await seed(pg);
    const seen = await withTenant(db, { workspaceIds: ["wA"] }, async (tx) => ({
      projects: (await tx.select().from(schema.projects)).map((p) => p.id),
      ledger: (await tx.select().from(schema.creditsLedger)).map((r) => r.workspaceId),
    }));
    expect(seen).toEqual({ projects: ["pA"], ledger: ["wA"] });
    // An individually shared project (guest Reviewer) becomes visible, nothing else from that workspace.
    const guest = await withTenant(db, { workspaceIds: [], projectIds: ["pB"] }, async (tx) => (await tx.select().from(schema.projects)).map((p) => p.id));
    expect(guest).toEqual(["pB"]);
    // Updates outside the tenant touch nothing.
    const n = await withTenant(db, { workspaceIds: ["wA"] }, async (tx) => (await tx.update(schema.projects).set({ title: "hacked" }).where(sql`id = 'pB'`).returning()).length);
    expect(n).toBe(0);
    // The role ends with the transaction.
    expect((await db.select().from(schema.projects)).length).toBe(2);
    await pg.close();
  }, 60000);
});
