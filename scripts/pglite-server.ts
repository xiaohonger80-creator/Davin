import { existsSync, mkdirSync, unlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { runMigrations } from "@kvaos/db";

const port = Number(process.env.KVAOS_DB_PORT ?? 5433);
const host = "127.0.0.1";
const storageDir = resolve(process.env.KVAOS_STORAGE_DIR ?? "storage");
const dataDir = join(storageDir, "pgdata");
const stopFile = process.env.KVAOS_STOP_FILE ? resolve(process.env.KVAOS_STOP_FILE) : null;

mkdirSync(dataDir, { recursive: true });

const pg = new PGlite(dataDir);
await runMigrations(pg);

// Note: pglite-socket's .d.ts says default maxConnections is 100, but its runtime defaults to 1.
// Pass maxConnections explicitly so Web (:3000), Admin (:3001), and workers can share one DB safely.
const maxConnections = Number(process.env.KVAOS_DB_MAX_CONNECTIONS ?? 100);
const server = new PGLiteSocketServer({ db: pg, host, port, maxConnections });
await server.start();
console.log(`[db] PGlite listening on postgres://postgres@${host}:${port}/postgres (maxConnections=${maxConnections}, ${dataDir})`);

let stopping = false;
let stopTimer: ReturnType<typeof setInterval> | undefined;
const shutdown = async () => {
  if (stopping) return;
  stopping = true;
  if (stopTimer) clearInterval(stopTimer);
  await server.stop().catch(() => {});
  await pg.close().catch(() => {});
  process.exit(0);
};

if (stopFile) {
  stopTimer = setInterval(() => {
    if (!existsSync(stopFile)) return;
    try { unlinkSync(stopFile); } catch {}
    console.log("[db] Stop signal received, shutting down cleanly...");
    void shutdown();
  }, 500);
  stopTimer.unref();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
