import { afterAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { closeDb, getDb, getRaw, ledger, tables } from "./index";

/**
 * The production path (DATABASE_URL → node-postgres pool) against a real Postgres wire protocol:
 * PGlite served over TCP by pglite-socket, so no Docker or installed Postgres is needed.
 */
describe("node-postgres driver (DATABASE_URL)", () => {
  let server: PGLiteSocketServer | undefined;
  let pg: PGlite | undefined;
  afterAll(async () => {
    await closeDb();
    delete process.env.DATABASE_URL;
    await server?.stop();
    await pg?.close();
  });

  it("migrates over the wire and runs queries and ledger transactions", async () => {
    pg = await PGlite.create();
    const port = 55000 + Math.floor(Math.random() * 5000);
    server = new PGLiteSocketServer({ db: pg, port, host: "127.0.0.1" });
    await server.start();
    await closeDb();
    process.env.DATABASE_URL = `postgres://postgres@127.0.0.1:${port}/postgres`;
    process.env.DATABASE_POOL_MAX = "1"; // pglite-socket serves one connection at a time
    const db = await getDb();
    const raw = await getRaw();
    expect(raw.kind).toBe("postgres");
    const ids = (await raw.query<{ id: number }>("SELECT id FROM _migrations ORDER BY id")).rows.map((r) => Number(r.id));
    expect(ids.at(-1)).toBe(9);
    await db.insert(tables.workspaces).values({ id: "wPG", name: "PG" });
    await ledger.grant(db, "wPG", 50, "wire");
    await ledger.hold(db, { workspaceId: "wPG", jobId: "j1", amount: 20 });
    await ledger.capture(db, "j1", 15);
    expect(await ledger.balance(db, "wPG")).toBe(35);
  }, 60000);
});
