/**
 * Database operations CLI (docs/runbooks/database-restore.md).
 *
 *   node --import tsx scripts/db.ts migrate up|down|status
 *   node --import tsx scripts/db.ts backup [--data-dir DIR] [--out DIR]
 *   node --import tsx scripts/db.ts restore FILE [--data-dir DIR]     (refuses a non-empty target unless --force)
 *   node --import tsx scripts/db.ts drill [--keep]                     (backup → delete → restore → compare)
 *   node --import tsx scripts/db.ts cleanup                            (expired sessions and email links; run hourly)
 *
 * With DATABASE_URL set it uses pg_dump / pg_restore (custom format). Without it, the local PGlite data dir
 * (storage/pgdata) is dumped to a .tar.gz. Every backup gets a manifest with row counts and the file's SHA-256,
 * which the restore step checks.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { migrationStatus, rollbackLast, runMigrations, type Exec } from "../packages/db/src/migrate";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const has = (name: string) => args.includes(name);
const STORAGE = resolve(process.env.KVAOS_STORAGE_DIR ?? "storage");
const DATA_DIR = resolve(flag("--data-dir") ?? join(STORAGE, "pgdata"));
const OUT_DIR = resolve(flag("--out") ?? join(STORAGE, "backups"));
const URL_ = process.env.DATABASE_URL;

const COUNT_TABLES = ["users", "workspaces", "workspace_members", "projects", "compositions", "assets", "renders", "credits_ledger", "invoices", "audit_log"];
const sha = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");
const stamp = () => new Date().toISOString().replace(/[:.]/g, "-");

const counts = async (q: Exec) => {
  const out: Record<string, number> = {};
  for (const t of COUNT_TABLES) {
    try {
      out[t] = Number((await q.query<{ n: string }>(`SELECT count(*) AS n FROM ${t}`)).rows[0]?.n ?? 0);
    } catch {
      out[t] = -1; // table missing in an older schema
    }
  }
  return out;
};

const balanceSum = async (q: Exec) => Number((await q.query<{ s: string }>("SELECT coalesce(sum(amount),0) AS s FROM credits_ledger")).rows[0]?.s ?? 0);

const withPglite = async <T>(dir: string, fn: (pg: PGlite) => Promise<T>) => {
  const pg = new PGlite(dir);
  try {
    return await fn(pg);
  } finally {
    await pg.close();
  }
};

const withPg = async <T>(fn: (q: Exec) => Promise<T>) => {
  const { Client } = (await import("pg")).default;
  const c = new Client({ connectionString: URL_ });
  await c.connect();
  try {
    return await fn({ exec: (s) => c.query(s), query: async <R,>(s: string, p?: unknown[]) => ({ rows: (await c.query(s, p as unknown[])).rows as R[] }) });
  } finally {
    await c.end();
  }
};

const db = <T,>(fn: (q: Exec) => Promise<T>) => (URL_ ? withPg(fn) : withPglite(DATA_DIR, fn));

export const backup = async (): Promise<{ file: string; manifest: string }> => {
  mkdirSync(OUT_DIR, { recursive: true });
  const name = `kvaos-${URL_ ? "pg" : "pglite"}-${stamp()}`;
  let file: string;
  let rows: Record<string, number>;
  let ledgerSum: number;
  if (URL_) {
    file = join(OUT_DIR, `${name}.dump`);
    const r = spawnSync("pg_dump", ["--format=custom", "--no-owner", "--file", file, URL_], { stdio: "inherit" });
    if (r.status !== 0) throw new Error("pg_dump failed (is the PostgreSQL client installed?)");
    ({ rows, ledgerSum } = await withPg(async (q) => ({ rows: await counts(q), ledgerSum: await balanceSum(q) })));
  } else {
    if (!existsSync(DATA_DIR)) throw new Error(`No database at ${DATA_DIR}`);
    file = join(OUT_DIR, `${name}.tar.gz`);
    ({ rows, ledgerSum } = await withPglite(DATA_DIR, async (pg) => {
      const result = { rows: await counts(pg), ledgerSum: await balanceSum(pg) };
      const dump = await pg.dumpDataDir("gzip");
      writeFileSync(file, Buffer.from(await dump.arrayBuffer()));
      return result;
    }));
  }
  const manifest = join(OUT_DIR, `${name}.json`);
  writeFileSync(manifest, JSON.stringify({ file: basename(file), sha256: sha(file), createdAt: new Date().toISOString(), kind: URL_ ? "postgres" : "pglite", rows, ledgerSum }, null, 2));
  return { file, manifest };
};

export const restore = async (file: string) => {
  const manifestPath = file.replace(/\.(dump|tar\.gz)$/, ".json");
  const manifest = existsSync(manifestPath) ? (JSON.parse(readFileSync(manifestPath, "utf8")) as { sha256: string; rows: Record<string, number>; ledgerSum: number }) : null;
  if (manifest && manifest.sha256 !== sha(file)) throw new Error("Backup file does not match its manifest (SHA-256 differs). Stop and find a good backup.");
  if (URL_) {
    const r = spawnSync("pg_restore", ["--clean", "--if-exists", "--no-owner", "--single-transaction", "--dbname", URL_, file], { stdio: "inherit" });
    if (r.status !== 0) throw new Error("pg_restore failed");
  } else {
    if (existsSync(DATA_DIR) && readdirSync(DATA_DIR).length && !has("--force")) throw new Error(`${DATA_DIR} is not empty. Stop the app, move it aside, or pass --force.`);
    rmSync(DATA_DIR, { recursive: true, force: true });
    mkdirSync(dirname(DATA_DIR), { recursive: true });
    const blob = new Blob([readFileSync(file)]);
    const pg = new PGlite(DATA_DIR, { loadDataDir: blob });
    await pg.waitReady;
    await pg.close();
  }
  const after = await db(async (q) => ({ rows: await counts(q), ledgerSum: await balanceSum(q) }));
  if (manifest) {
    const diff = Object.entries(manifest.rows).filter(([t, n]) => after.rows[t] !== n);
    if (diff.length || after.ledgerSum !== manifest.ledgerSum) throw new Error(`Restored data differs from the backup: ${JSON.stringify({ diff, ledger: [manifest.ledgerSum, after.ledgerSum] })}`);
  }
  return after;
};

const main = async () => {
  const [cmd, sub] = args;
  if (cmd === "migrate") {
    await db(async (q) => {
      if (sub === "up") console.log("applied:", await runMigrations(q));
      else if (sub === "down") console.log("rolled back:", await rollbackLast(q));
      else console.table(await migrationStatus(q));
    });
  } else if (cmd === "cleanup") {
    // Expired sessions and used/expired email links pile up with thousands of users; the indexes from migration 8
    // keep these deletes cheap. Safe to run at any time (cron hourly).
    await db(async (q) => {
      const s = await q.query(`DELETE FROM sessions WHERE expires_at < now() RETURNING 1`);
      const e = await q.query(`DELETE FROM email_tokens WHERE expires_at < now() - interval '1 day' OR used_at < now() - interval '1 day' RETURNING 1`);
      console.log(`deleted ${s.rows.length} expired sessions, ${e.rows.length} old email links`);
    });
  } else if (cmd === "backup") {
    console.log(await backup());
  } else if (cmd === "restore") {
    if (!sub) throw new Error("restore FILE");
    console.log("restored, row counts match the manifest:", await restore(resolve(sub)));
  } else if (cmd === "drill") {
    const t0 = Date.now();
    const b = await backup();
    const before = JSON.parse(readFileSync(b.manifest, "utf8")) as { rows: Record<string, number>; ledgerSum: number };
    console.log(`1/4 backup ${basename(b.file)} (${before.rows.projects} projects, ledger sum ${before.ledgerSum})`);
    if (URL_) {
      await withPg((q) => q.exec("DROP SCHEMA public CASCADE; CREATE SCHEMA public;"));
    } else {
      rmSync(DATA_DIR, { recursive: true, force: true });
    }
    console.log("2/4 database deleted");
    const gone = URL_ ? null : existsSync(DATA_DIR);
    if (gone) throw new Error("delete failed");
    const after = await restore(b.file);
    console.log("3/4 restored");
    console.log(`4/4 verified: ${JSON.stringify(after.rows)} ledger ${after.ledgerSum} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
    if (!has("--keep")) rmSync(b.file, { force: true });
  } else {
    console.log(readFileSync(new URL(import.meta.url), "utf8").split("\n").slice(1, 12).join("\n"));
  }
};

if (resolve(process.argv[1] ?? "") === resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"))) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
