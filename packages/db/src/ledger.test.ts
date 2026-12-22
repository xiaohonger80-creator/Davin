import { describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "./schema";
import { runMigrations } from "./migrate";
import * as ledger from "./ledger";

const setup = async () => {
  const pg = new PGlite("memory://");
  await runMigrations(pg);
  const db = drizzle(pg, { schema });
  await db.insert(schema.workspaces).values({ id: "ws1", name: "w" });
  return db;
};

describe("credits ledger", () => {
  it("hold → capture charges the exact cost; hold → release charges nothing; balance = sum of the ledger", async () => {
    const db = await setup();
    await ledger.grant(db, "ws1", 100, "seed");
    expect(await ledger.balance(db, "ws1")).toBe(100);

    await ledger.hold(db, { workspaceId: "ws1", jobId: "j1", amount: 15, modelId: "wan22-i2v" });
    expect(await ledger.balance(db, "ws1")).toBe(85);
    expect(await ledger.committed(db, { workspaceId: "ws1" })).toBe(15);
    await ledger.capture(db, "j1", 12);
    expect(await ledger.balance(db, "ws1")).toBe(88);

    await ledger.hold(db, { workspaceId: "ws1", jobId: "j2", amount: 10 });
    await ledger.release(db, "j2");
    expect(await ledger.balance(db, "ws1")).toBe(88);
    expect(await ledger.committed(db, { workspaceId: "ws1" })).toBe(12);

    const rows = await ledger.entries(db, "ws1");
    expect(rows.reduce((s, r) => s + r.amount, 0)).toBe(await ledger.balance(db, "ws1"));
    expect(rows.map((r) => r.kind).sort()).toEqual(["capture", "grant", "hold", "hold", "release", "release"]);
  });

  it("never charges twice for the same job (repeated hold / capture / release are no-ops)", async () => {
    const db = await setup();
    await ledger.grant(db, "ws1", 50, "seed");
    expect(await ledger.hold(db, { workspaceId: "ws1", jobId: "j", amount: 9 })).toBe(true);
    expect(await ledger.hold(db, { workspaceId: "ws1", jobId: "j", amount: 9 })).toBe(false);
    await ledger.capture(db, "j", 9);
    await ledger.capture(db, "j", 9);
    expect(await ledger.release(db, "j")).toBe(false);
    expect(await ledger.balance(db, "ws1")).toBe(41);
  });

  it("refunds at most what was captured; usage groups settled spend", async () => {
    const db = await setup();
    await ledger.grant(db, "ws1", 100, "seed");
    await ledger.hold(db, { workspaceId: "ws1", jobId: "a", amount: 6, modelId: "flux-dev", agent: "davin" });
    await ledger.capture(db, "a", 6);
    await ledger.hold(db, { workspaceId: "ws1", jobId: "b", amount: 15, modelId: "wan22-i2v", agent: "user" });
    await ledger.capture(db, "b", 15);
    await expect(ledger.refund(db, "a", 7, "too much")).rejects.toThrow(/1–6/);
    await ledger.refund(db, "a", 2, "bad hands");
    expect(await ledger.balance(db, "ws1")).toBe(81);
    const u = await ledger.usage(db, "ws1");
    expect(u.byModel).toEqual([
      { key: "wan22-i2v", credits: 15, jobs: 1 },
      { key: "flux-dev", credits: 4, jobs: 1 },
    ]);
    expect(u.byAgent.find((x) => x.key === "davin")!.credits).toBe(4);
  });

  it("seeds welcome credits once for existing workspaces", async () => {
    const pg = new PGlite("memory://");
    const { MIGRATIONS } = await import("./migrate");
    await pg.exec("CREATE TABLE IF NOT EXISTS _migrations (id integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
    for (const m of MIGRATIONS.filter((x) => x.id < 4)) {
      await pg.exec(m.sql);
      await pg.query("INSERT INTO _migrations (id) VALUES ($1)", [m.id]);
    }
    await pg.query("INSERT INTO workspaces (id, name) VALUES ('old', 'o')");
    await runMigrations(pg);
    const db = drizzle(pg, { schema });
    expect(await ledger.balance(db, "old")).toBe(1000);
  });
});