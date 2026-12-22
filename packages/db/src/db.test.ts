import { describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import * as schema from "./schema";
import { runMigrations } from "./migrate";
import * as history from "./history";

describe("database", () => {
  it("migrates twice without errors and stores a project with a composition", async () => {
    const pg = new PGlite();
    await runMigrations(pg);
    await runMigrations(pg); // idempotent
    const db = drizzle(pg, { schema });
    await db.insert(schema.users).values({ id: "u1", email: "a@b.c", passwordHash: "x" });
    await db.insert(schema.workspaces).values({ id: "w1", name: "W" });
    await db.insert(schema.projects).values({ id: "p1", workspaceId: "w1", title: "P" });
    await db.insert(schema.compositions).values({ projectId: "p1", version: 1, doc: { id: "d" } });
    const rows = await db.select().from(schema.compositions).where(eq(schema.compositions.projectId, "p1"));
    expect(rows[0]!.doc).toEqual({ id: "d" });
    await pg.close();
  }, 30000);

  it("history: undo, redo, branching after undo, restore, snapshots", async () => {
    const pg = new PGlite();
    await runMigrations(pg);
    const db = drizzle(pg, { schema });
    await db.insert(schema.workspaces).values({ id: "w1", name: "W" });
    await db.insert(schema.projects).values({ id: "p1", workspaceId: "w1", title: "P" });
    const doc = (n: number) => ({ id: "p1", n });
    for (const n of [1, 2, 3]) await history.saveVersion(db, "p1", doc(n), { summary: `edit ${n}` });
    expect((await history.headComposition(db, "p1"))!.version).toBe(3);
    expect(await history.historyState(db, "p1")).toEqual({ head: 3, canUndo: true, canRedo: false });

    expect((await history.undo(db, "p1"))!.version).toBe(2);
    expect((await history.undo(db, "p1"))!.version).toBe(1);
    expect(await history.undo(db, "p1")).toBeNull(); // nothing before v1
    expect((await history.redo(db, "p1"))!.version).toBe(2);
    expect(await history.historyState(db, "p1")).toEqual({ head: 2, canUndo: true, canRedo: true });

    // A new edit after undo branches from v2; redo then has nowhere to go and v3 is off the current path.
    const b = await history.saveVersion(db, "p1", doc(4), { summary: "branch" });
    expect(b.version).toBe(4);
    expect(await history.historyState(db, "p1")).toEqual({ head: 4, canUndo: true, canRedo: false });
    expect((await history.undo(db, "p1"))!.version).toBe(2);
    expect((await history.redo(db, "p1"))!.version).toBe(4); // newest child of v2
    const list = await history.listHistory(db, "p1");
    expect(list.map((r) => [r.version, r.onPath, r.isHead])).toEqual([
      [4, true, true],
      [3, false, false],
      [2, true, false],
      [1, true, false],
    ]);

    await history.nameSnapshot(db, "p1", 3, "before cuts");
    const r = await history.restoreVersion(db, "p1", 3);
    expect(r!.version).toBe(5);
    const head = await history.headComposition(db, "p1");
    expect([head!.summary, (head!.doc as { n: number }).n, head!.parentVersion]).toEqual(['Restored v3 "before cuts"', 3, 4]);
    await pg.close();
  }, 30000);
});
