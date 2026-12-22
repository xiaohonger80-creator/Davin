import { and, eq, gte, inArray, sql } from "drizzle-orm";
import type { PgliteDatabase } from "drizzle-orm/pglite";
import * as schema from "./schema";
import { creditsLedger } from "./schema";

type DB = PgliteDatabase<typeof schema>;
const newId = (prefix: string) => `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;

/**
 * Append-only credits ledger. Every row's `amount` is its signed effect on the balance:
 * grant +, hold −, release +, capture −, refund +, adjust ±. The balance is always SUM(amount); nothing is
 * ever updated or deleted. A unique index on (job_id, kind) makes each job's hold/release/capture/refund
 * happen at most once, so a retried call can never charge twice.
 */

export type LedgerKind = "grant" | "hold" | "capture" | "release" | "refund" | "adjust";
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type Q = DB | Tx;

const insert = async (db: Q, row: { workspaceId: string; kind: LedgerKind; amount: number; reason?: string; projectId?: string | null; jobId?: string | null; modelId?: string | null; agent?: string | null; refId?: string | null }) => {
  if (!Number.isInteger(row.amount)) throw new Error("Ledger amounts are whole credits");
  const id = newId("led");
  // ON CONFLICT on the (job_id, kind) unique index: a repeated hold/capture/release for the same job is a no-op.
  const inserted = await db
    .insert(creditsLedger)
    .values({ id, reason: "", ...row })
    .onConflictDoNothing()
    .returning({ id: creditsLedger.id });
  return inserted.length > 0;
};

export const grant = (db: Q, workspaceId: string, amount: number, reason: string) => {
  if (amount <= 0) throw new Error("A grant must be positive");
  return insert(db, { workspaceId, kind: "grant", amount, reason });
};

export const adjust = (db: Q, workspaceId: string, amount: number, reason: string) => insert(db, { workspaceId, kind: "adjust", amount, reason });

/** Reserve credits for a job before it is submitted. */
export const hold = (db: Q, a: { workspaceId: string; jobId: string; amount: number; projectId?: string | null; modelId?: string; agent?: string; reason?: string }) => {
  if (a.amount < 0) throw new Error("A hold cannot be negative");
  return insert(db, { workspaceId: a.workspaceId, kind: "hold", amount: -a.amount, jobId: a.jobId, projectId: a.projectId, modelId: a.modelId, agent: a.agent, reason: a.reason ?? "hold" });
};

const holdRow = async (db: Q, jobId: string) => {
  const [row] = await db.select().from(creditsLedger).where(and(eq(creditsLedger.jobId, jobId), eq(creditsLedger.kind, "hold")));
  return row ?? null;
};

/** Job succeeded: free the hold and charge the exact provider cost (one transaction). */
export const capture = async (db: DB, jobId: string, actual: number, reason = "capture") => {
  if (!Number.isInteger(actual) || actual < 0) throw new Error("Capture must be whole, non-negative credits");
  return db.transaction(async (tx) => {
    const h = await holdRow(tx, jobId);
    if (!h) throw new Error(`No hold for job ${jobId}`);
    const base = { workspaceId: h.workspaceId, jobId, projectId: h.projectId, modelId: h.modelId, agent: h.agent };
    await insert(tx, { ...base, kind: "release", amount: -h.amount, reason: "hold settled" });
    return insert(tx, { ...base, kind: "capture", amount: -actual, reason });
  });
};

/** Job failed or was cancelled: give the held credits back. */
export const release = async (db: Q, jobId: string, reason = "job failed") => {
  const h = await holdRow(db, jobId);
  if (!h) return false;
  return insert(db, { workspaceId: h.workspaceId, kind: "release", amount: -h.amount, jobId, projectId: h.projectId, modelId: h.modelId, agent: h.agent, reason });
};

/** Credits returned after a capture (e.g. unusable output). At most the captured amount. */
export const refund = async (db: Q, jobId: string, amount: number, reason: string) => {
  const [cap] = await db.select().from(creditsLedger).where(and(eq(creditsLedger.jobId, jobId), eq(creditsLedger.kind, "capture")));
  if (!cap) throw new Error(`Nothing captured for job ${jobId}`);
  if (amount <= 0 || amount > -cap.amount) throw new Error(`Refund must be 1–${-cap.amount} credits`);
  return insert(db, { workspaceId: cap.workspaceId, kind: "refund", amount, jobId, projectId: cap.projectId, modelId: cap.modelId, agent: cap.agent, reason });
};

const num = (v: unknown) => Number(v ?? 0);

/** The balance: always the sum of the ledger. */
export const balance = async (db: Q, workspaceId: string): Promise<number> => {
  const [r] = await db.select({ s: sql<string>`coalesce(sum(${creditsLedger.amount}), 0)` }).from(creditsLedger).where(eq(creditsLedger.workspaceId, workspaceId));
  return num(r?.s);
};

const SPEND = ["hold", "release", "capture", "refund"] as const;

/**
 * Credits spent or reserved (captures + open holds − refunds) by a workspace, optionally since a time and/or for
 * one project. Used for the daily cap and the plan budget.
 */
export const committed = async (db: Q, a: { workspaceId: string; since?: Date; projectId?: string }): Promise<number> => {
  const conds = [eq(creditsLedger.workspaceId, a.workspaceId), inArray(creditsLedger.kind, [...SPEND])];
  if (a.since) conds.push(gte(creditsLedger.createdAt, a.since));
  if (a.projectId) conds.push(eq(creditsLedger.projectId, a.projectId));
  const [r] = await db.select({ s: sql<string>`coalesce(sum(${creditsLedger.amount}), 0)` }).from(creditsLedger).where(and(...conds));
  return -num(r?.s);
};

export const startOfDay = (d = new Date()) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/** Usage page: settled spend (captures − refunds) grouped by project, model and agent. */
export const usage = async (db: Q, workspaceId: string, since?: Date) => {
  const conds = [eq(creditsLedger.workspaceId, workspaceId), inArray(creditsLedger.kind, ["capture", "refund"])];
  if (since) conds.push(gte(creditsLedger.createdAt, since));
  const group = async (col: typeof creditsLedger.projectId | typeof creditsLedger.modelId | typeof creditsLedger.agent) =>
    (
      await db
        .select({ key: col, credits: sql<string>`-sum(${creditsLedger.amount})`, jobs: sql<string>`count(*) filter (where ${creditsLedger.kind} = 'capture')` })
        .from(creditsLedger)
        .where(and(...conds))
        .groupBy(col)
    )
      .map((r) => ({ key: r.key ?? "—", credits: num(r.credits), jobs: num(r.jobs) }))
      .sort((a, b) => b.credits - a.credits);
  return { byProject: await group(creditsLedger.projectId), byModel: await group(creditsLedger.modelId), byAgent: await group(creditsLedger.agent) };
};

export const entries = (db: Q, workspaceId: string, limit = 100) =>
  db.select().from(creditsLedger).where(eq(creditsLedger.workspaceId, workspaceId)).orderBy(sql`${creditsLedger.createdAt} desc, ${creditsLedger.id} desc`).limit(limit);
