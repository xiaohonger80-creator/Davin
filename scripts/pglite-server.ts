import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { runMigrations } from "@kvaos/db";

const port = Number(process.env.KVAOS_DB_PORT ?? 5433);
const host = "127.0.0.1";
const storageDir = resolve(process.env.KVAOS_STORAGE_DIR ?? "storage");
const dataDir = join(storageDir, "pgdata");

mkdirSync(dataDir, { recursive: true });

const pg = new PGlite(dataDir);
await runMigrations(pg);

const server = new PGLiteSocketServer({ db: pg, host, port });
await server.start();
console.log(`[db] PGlite listening on postgres://postgres@${host}:${port}/postgres (${dataDir})`);

let stopping = false;
const shutdown = async () => {
  if (stopping) return;
  stopping = true;
  await server.stop().catch(() => {});
  await pg.close().catch(() => {});
  process.exit(0);
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
