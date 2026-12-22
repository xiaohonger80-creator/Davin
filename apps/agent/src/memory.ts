import { and, desc, eq, getDb, isNull, newId, or, tables } from "@kvaos/db";

/**
 * Davin's memory (master prompt §14.6): three scopes.
 *  - workspace: lasting preferences (brand colours, default voice, caption style, tone).
 *  - project:   decisions for one video.
 *  - skill:     what worked (model quality from QC, presets, pacing) — feeds the router.
 * Recall ranks by a local text embedding (hashed character n-grams, so Khmer without spaces works) plus usage.
 * In production the same vectors can live in a pgvector column; nothing here needs a network call.
 */

export type MemoryScope = "workspace" | "project" | "skill";
export const MEMORY_KINDS = ["pref", "brand", "voice", "caption_style", "model_score", "preset", "pacing", "fact", "decision"] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];

const DIM = 256;
const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

/** Normalised bag of hashed character 2–3-grams and words. */
export const embed = (text: string): number[] => {
  const v = new Array<number>(DIM).fill(0);
  const t = text.toLowerCase().normalize("NFC").replace(/[\u200b\u200c\u200d]/g, "");
  for (const w of t.split(/[\s.,;:!?()[\]{}"'“”«»។៕]+/).filter(Boolean)) v[hash(`w:${w}`) % DIM]! += 2;
  const s = ` ${t.replace(/\s+/g, " ")} `;
  for (let n = 2; n <= 3; n++) for (let i = 0; i + n <= s.length; i++) v[hash(s.slice(i, i + n)) % DIM]! += 1;
  const norm = Math.sqrt(v.reduce((a, b) => a + b * b, 0)) || 1;
  return v.map((x) => Math.round((x / norm) * 1e4) / 1e4);
};

export const cosine = (a: number[], b: number[]) => {
  let s = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) s += a[i]! * b[i]!;
  return s;
};

const SECRET = /(sk-[a-z0-9-]{10,}|hf_[a-z0-9]{10,}|api[_-]?key|password|passwd|secret|token|bearer\s)/i;

export const saveMemory = async (m: { workspaceId: string; scope?: MemoryScope; projectId?: string | null; kind?: MemoryKind; key: string; value: string; meta?: Record<string, unknown> }) => {
  if (SECRET.test(`${m.key} ${m.value}`)) throw new Error("Refused: memories must not contain secrets.");
  const scope = m.scope ?? "workspace";
  if (scope === "project" && !m.projectId) throw new Error("Project memory needs a project");
  const projectId = scope === "project" ? m.projectId! : null;
  const db = await getDb();
  const M = tables.memories;
  const where = and(eq(M.workspaceId, m.workspaceId), eq(M.scope, scope), projectId ? eq(M.projectId, projectId) : isNull(M.projectId), eq(M.key, m.key));
  const [cur] = await db.select().from(M).where(where);
  const embedding = embed(`${m.key} ${m.value}`);
  if (cur) {
    await db.update(M).set({ value: m.value, kind: m.kind ?? (cur.kind as MemoryKind), embedding, meta: { ...(cur.meta as object), ...(m.meta ?? {}) }, updatedAt: new Date() }).where(eq(M.id, cur.id));
    return { id: cur.id, updated: true };
  }
  const id = newId("mem");
  await db.insert(M).values({ id, workspaceId: m.workspaceId, scope, projectId, kind: m.kind ?? "pref", key: m.key, value: m.value, embedding, meta: m.meta ?? {} });
  return { id, updated: false };
};

export type MemoryRow = { id: string; scope: string; projectId: string | null; kind: string; key: string; value: string; uses: number; meta: unknown; updatedAt: Date; score?: number };

/** Workspace + this project's + skill memories; ranked by similarity to `query` when given. Marks the top ones used. */
export const recall = async (q: { workspaceId: string; projectId?: string | null; query?: string; kinds?: MemoryKind[]; scopes?: MemoryScope[]; limit?: number; touch?: boolean }): Promise<MemoryRow[]> => {
  const db = await getDb();
  const M = tables.memories;
  const rows = await db
    .select()
    .from(M)
    .where(and(eq(M.workspaceId, q.workspaceId), q.projectId ? or(isNull(M.projectId), eq(M.projectId, q.projectId)) : isNull(M.projectId)))
    .orderBy(desc(M.updatedAt));
  let out: MemoryRow[] = rows
    .filter((r) => (!q.kinds || q.kinds.includes(r.kind as MemoryKind)) && (!q.scopes || q.scopes.includes(r.scope as MemoryScope)))
    .map((r) => ({ id: r.id, scope: r.scope, projectId: r.projectId, kind: r.kind, key: r.key, value: r.value, uses: r.uses, meta: r.meta, updatedAt: r.updatedAt, _e: r.embedding as number[] | null }) as MemoryRow & { _e: number[] | null });
  if (q.query) {
    const qe = embed(q.query);
    out = out
      .map((r) => {
        const e = (r as MemoryRow & { _e: number[] | null })._e;
        // Project decisions and frequently used memories rank a little higher.
        return { ...r, score: (e ? cosine(qe, e) : 0) + (r.scope === "project" ? 0.05 : 0) + Math.min(0.1, r.uses * 0.01) };
      })
      .sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  }
  out = out.slice(0, q.limit ?? 30).map(({ _e, ...r }: MemoryRow & { _e?: unknown }) => r);
  if (q.touch && out.length) for (const r of out.slice(0, 5)) await db.update(M).set({ uses: r.uses + 1 }).where(eq(M.id, r.id));
  return out;
};

export const forgetMemory = async (workspaceId: string, id: string) => {
  const db = await getDb();
  const r = await db.delete(tables.memories).where(and(eq(tables.memories.workspaceId, workspaceId), eq(tables.memories.id, id))).returning({ id: tables.memories.id });
  return r.length > 0;
};

/* ---------- skill memory: model quality learned from QC and the user's picks ---------- */

type ModelScore = { n: number; good: number; bad: number };

/** Records how a model's output fared (QC pass/fail, the user kept or regenerated it). */
export const recordModelOutcome = async (workspaceId: string, modelId: string, good: boolean, note?: string) => {
  const key = `model:${modelId}`;
  const [cur] = (await recall({ workspaceId, kinds: ["model_score"], scopes: ["skill"], limit: 500 })).filter((r) => r.key === key);
  const s: ModelScore = cur ? (JSON.parse(cur.value) as ModelScore) : { n: 0, good: 0, bad: 0 };
  s.n += 1;
  if (good) s.good += 1;
  else s.bad += 1;
  await saveMemory({ workspaceId, scope: "skill", kind: "model_score", key, value: JSON.stringify(s), meta: note ? { lastNote: note } : undefined });
  return s;
};

/**
 * Router quality offsets (−2…+2 on the 0–10 quality scale) from this workspace's history. Needs at least 3 outcomes per model;
 * a smoothed good-rate above or below 50 % moves the model's quality score.
 */
export const skillBoosts = async (workspaceId: string): Promise<Record<string, number>> => {
  const rows = await recall({ workspaceId, kinds: ["model_score"], scopes: ["skill"], limit: 500 });
  const out: Record<string, number> = {};
  for (const r of rows) {
    const s = JSON.parse(r.value) as ModelScore;
    if (s.n < 3) continue;
    const rate = (s.good + 1) / (s.n + 2);
    out[r.key.replace(/^model:/, "")] = Math.round(Math.max(-2, Math.min(2, (rate - 0.5) * 5)) * 100) / 100;
  }
  return out;
};
