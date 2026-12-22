import { PGlite } from "@electric-sql/pglite";
import { drizzle, type PgliteDatabase } from "drizzle-orm/pglite";
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import * as schema from "./schema";
import { runMigrations, type Exec } from "./migrate";

export * as tables from "./schema";
export { runMigrations, rollbackLast, migrationStatus, MIGRATIONS, type Exec } from "./migrate";
export * as history from "./history";
export * as ledger from "./ledger";
export { eq, and, desc, asc, sql, inArray, gte, lte, or, isNull, ne, isNotNull, count, ilike } from "drizzle-orm";

export type DB = PgliteDatabase<typeof schema>;

type Holder = { db: DB; raw: Exec; close: () => Promise<void>; ready: Promise<unknown>; kind: "pglite" | "postgres" };
const g = globalThis as unknown as { __kvaosDb?: Holder };

export const storageDir = () => resolve(/*turbopackIgnore: true*/ process.env.KVAOS_STORAGE_DIR ?? "storage");

/** node-postgres pool (staging/production). Loaded only when DATABASE_URL is set. */
const openPostgres = async (url: string): Promise<Holder> => {
  const { Pool } = (await import(/*turbopackIgnore: true*/ "pg")).default;
  const { drizzle: drizzlePg } = await import("drizzle-orm/node-postgres");
  const pool = new Pool({
    connectionString: url,
    max: Number(process.env.DATABASE_POOL_MAX ?? 10),
    ssl: /sslmode=require/.test(url) ? { rejectUnauthorized: process.env.DATABASE_SSL_INSECURE !== "1" } : undefined,
  });
  const raw: Exec = {
    exec: (s) => pool.query(s),
    query: async <T,>(s: string, p?: unknown[]) => ({ rows: (await pool.query(s, p as unknown[])).rows as T[] }),
  };
  // One migrator at a time across instances: a session advisory lock on a dedicated client.
  const migrate = async () => {
    const client = await pool.connect();
    try {
      await client.query("SELECT pg_advisory_lock(735107)");
      const c: Exec = { exec: (s) => client.query(s), query: async <T,>(s: string, p?: unknown[]) => ({ rows: (await client.query(s, p as unknown[])).rows as T[] }) };
      if (process.env.KVAOS_SKIP_MIGRATIONS !== "1") await runMigrations(c);
    } finally {
      await client.query("SELECT pg_advisory_unlock(735107)").catch(() => {});
      client.release();
    }
  };
  return { db: drizzlePg(pool, { schema }) as unknown as DB, raw, close: () => pool.end(), ready: migrate(), kind: "postgres" };
};

/**
 * Local development uses PGlite (embedded Postgres, no Docker). With DATABASE_URL set (staging/production)
 * the same schema and migrations run on a real Postgres through node-postgres.
 * One instance per process; kept on globalThis so Next.js hot reload does not reopen it.
 */
const open = async (dataDir?: string): Promise<Holder> => {
  const url = process.env.DATABASE_URL;
  if (url && !dataDir) return openPostgres(url);
  const dir = dataDir ?? join(/*turbopackIgnore: true*/ storageDir(), "pgdata");
  if (dir !== "memory://") mkdirSync(dir, { recursive: true });
  const pg = new PGlite(dir);
  return { db: drizzle(pg, { schema }), raw: pg, close: () => pg.close(), ready: runMigrations(pg), kind: "pglite" };
};

let opening: Promise<Holder> | null = null;
const holder = async (dataDir?: string) => {
  if (!g.__kvaosDb) {
    opening ??= open(dataDir).then((h) => (g.__kvaosDb = h));
    await opening;
  }
  await g.__kvaosDb!.ready;
  return g.__kvaosDb!;
};

export const getDb = async (dataDir?: string): Promise<DB> => (await holder(dataDir)).db;

/** Raw SQL access (backups, health checks, row-level security sessions). */
export const getRaw = async (): Promise<Exec & { kind: "pglite" | "postgres" }> => {
  const h = await holder();
  return Object.assign(Object.create(null), { exec: h.raw.exec.bind(h.raw), query: h.raw.query.bind(h.raw), kind: h.kind });
};

export const closeDb = async () => {
  const h = g.__kvaosDb;
  g.__kvaosDb = undefined;
  opening = null;
  if (h) await h.close();
};

/**
 * Row-level security session: runs `fn` in a transaction as the restricted role `kvaos_app`, which only sees
 * rows of the given workspaces (and individually shared projects). Defence in depth behind the API checks.
 */
export const withTenant = async <T,>(db: DB, scope: { workspaceIds: string[]; projectIds?: string[] }, fn: (tx: Parameters<Parameters<DB["transaction"]>[0]>[0]) => Promise<T>): Promise<T> => {
  const { sql } = await import("drizzle-orm");
  const clean = (ids: string[]) => ids.filter((x) => /^[A-Za-z0-9_-]+$/.test(x)).join(",");
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('kvaos.workspace_ids', ${clean(scope.workspaceIds)}, true), set_config('kvaos.project_ids', ${clean(scope.projectIds ?? [])}, true)`);
    await tx.execute(sql`SET LOCAL ROLE kvaos_app`);
    return fn(tx);
  });
};

export const newId = (prefix: string): string =>
  `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
