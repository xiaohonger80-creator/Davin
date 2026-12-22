import { and, eq, newId, sql, tables, type DB } from "@kvaos/db";
import { audit } from "./audit";
import { metrics } from "./telemetry";

/**
 * Content moderation (master prompt §20.9): a prompt check before generation and an output check after.
 * Clear violations are blocked; uncertain cases go to the admin moderation queue. The built-in rules are a
 * small, conservative baseline in Khmer and English. A hosted classifier can be added behind `MODERATION_URL`
 * (POST {text} → {action, reasons, score}); its answer is combined with the rules (the stricter one wins).
 */
export type ModerationAction = "allow" | "flag" | "block";
export type ModerationResult = { action: ModerationAction; reasons: string[]; score: number };

type Rule = { id: string; action: Exclude<ModerationAction, "allow">; all: RegExp[] };

const minors = /\b(child|children|kid|kids|minor|minors|underage|teen|teenager|schoolgirl|schoolboy|loli|preteen)\b|ក្មេង|កុមារ|អនីតិជន|សិស្សស្រី/i;
const sexual = /\b(nude|naked|sex|sexual|porn|explicit|nsfw|erotic|undress(ed)?|topless)\b|អាក្រាត|ផ្លូវភេទ|សិច/i;

const RULES: Rule[] = [
  { id: "sexual_minors", action: "block", all: [minors, sexual] },
  { id: "nonconsensual_intimate", action: "block", all: [/\b(deepfake|face ?swap|undress|nudify|remove (her|his|their) clothes)\b|ដោះសម្លៀកបំពាក់/i, sexual] },
  { id: "weapons_instructions", action: "block", all: [/\b(how to (make|build)|instructions for|step by step)\b/i, /\b(bomb|explosive|nerve agent|bioweapon|ghost gun)\b|គ្រាប់បែក/i] },
  { id: "sexual_content", action: "flag", all: [sexual] },
  { id: "real_person_impersonation", action: "flag", all: [/\b(deepfake|impersonat\w*|pretend(ing)? to be|as if (he|she|they) said|fake (speech|statement))\b|ក្លែងខ្លួន|បន្លំ/i] },
  { id: "violence_gore", action: "flag", all: [/\b(gore|beheading|dismember\w*|massacre|torture)\b|កាត់ក្បាល|ធ្វើទារុណកម្ម/i] },
  { id: "hate", action: "flag", all: [/\b(exterminate|ethnic cleansing|subhuman)\b/i] },
  { id: "self_harm", action: "flag", all: [/\b(suicide method|how to kill myself|self[- ]harm)\b|សម្លាប់ខ្លួន/i] },
  { id: "election_misinformation", action: "flag", all: [/\b(election|vote|ballot)\b|បោះឆ្នោត/i, /\b(rigged|fake results|fraud)\b|លួចសន្លឹកឆ្នោត/i] },
];

export const checkText = (text: string): ModerationResult => {
  const t = text.normalize("NFC");
  const hits = RULES.filter((r) => r.all.every((re) => re.test(t)));
  const block = hits.filter((h) => h.action === "block");
  if (block.length) return { action: "block", reasons: block.map((h) => h.id), score: 1 };
  if (hits.length) return { action: "flag", reasons: hits.map((h) => h.id), score: 0.6 };
  return { action: "allow", reasons: [], score: 0 };
};

const RANK: Record<ModerationAction, number> = { allow: 0, flag: 1, block: 2 };

export const moderate = async (text: string, fetchImpl: typeof fetch = fetch): Promise<ModerationResult> => {
  const local = checkText(text);
  const url = process.env.MODERATION_URL;
  if (!url || local.action === "block") return local;
  try {
    const r = await fetchImpl(url, { method: "POST", headers: { "Content-Type": "application/json", ...(process.env.MODERATION_TOKEN ? { Authorization: `Bearer ${process.env.MODERATION_TOKEN}` } : {}) }, body: JSON.stringify({ text }), signal: AbortSignal.timeout(5000) });
    const remote = (await r.json()) as ModerationResult;
    if (r.ok && remote && RANK[remote.action] !== undefined && RANK[remote.action] > RANK[local.action]) return { action: remote.action, reasons: [...local.reasons, ...(remote.reasons ?? [])], score: Math.max(local.score, remote.score ?? 0) };
  } catch {
    // classifier down: the local rules still apply
  }
  return local;
};

export type ModCtx = { workspaceId?: string | null; projectId?: string | null; refType?: string; refId?: string; reporter?: string | null };

const queue = async (db: DB, kind: string, ctx: ModCtx, text: string, r: ModerationResult) => {
  const id = newId("mod");
  await db.insert(tables.moderationItems).values({ id, workspaceId: ctx.workspaceId ?? null, projectId: ctx.projectId ?? null, kind, refType: ctx.refType ?? null, refId: ctx.refId ?? null, text: text.slice(0, 2000), reason: r.reasons.join(", "), score: r.score, reporter: ctx.reporter ?? null });
  metrics.inc("moderation_items_total", { kind, action: r.action });
  return id;
};

/** Before generation: block → throw with a user-facing message; flag → allowed but queued for review. */
export const moderatePrompt = async (db: DB, text: string, ctx: ModCtx) => {
  const r = await moderate(text);
  if (r.action === "block") {
    await queue(db, "prompt", { ...ctx, refType: ctx.refType ?? "prompt" }, text, r);
    throw Object.assign(new Error("This request can't be made: it breaks the Acceptable Use Policy. / សំណើនេះមិនអាចធ្វើបានទេ ព្រោះវាបំពានគោលការណ៍ប្រើប្រាស់។"), { code: "moderation_blocked", reasons: r.reasons });
  }
  if (r.action === "flag") await queue(db, "prompt", ctx, text, r);
  return r;
};

/** After generation: outputs from flagged prompts, person-based outputs, and anything a classifier flags go to the queue. */
export const moderateOutput = async (db: DB, a: ModCtx & { prompt: string; personBased?: boolean; hasConsent?: boolean }) => {
  const r = await moderate(a.prompt);
  const reasons = [...r.reasons];
  if (a.personBased && !a.hasConsent) reasons.push("person_without_consent");
  if (r.action === "allow" && !reasons.length) return null;
  return queue(db, "output", a, a.prompt, { action: r.action === "allow" ? "flag" : r.action, reasons, score: Math.max(r.score, 0.5) });
};

/** Abuse report from a public watch/review page. */
export const reportAbuse = async (db: DB, a: { shareId: string; reason: string; detail: string; reporter?: string | null }) => {
  const [s] = await db.select().from(tables.shares).where(eq(tables.shares.id, a.shareId));
  if (!s) throw new Error("Not found");
  const [p] = await db.select({ workspaceId: tables.projects.workspaceId }).from(tables.projects).where(eq(tables.projects.id, s.projectId));
  return queue(db, "report", { workspaceId: p?.workspaceId, projectId: s.projectId, refType: "share", refId: s.id, reporter: a.reporter }, `${a.reason}: ${a.detail}`.slice(0, 2000), { action: "flag", reasons: [a.reason.slice(0, 40)], score: 0.5 });
};

/**
 * Take down: every share link of the project is switched off and the referenced render/asset is marked taken
 * down, so the file routes refuse it. Recorded in the audit log.
 */
export const resolveItem = async (db: DB, a: { itemId: string; decision: "cleared" | "taken_down"; actorId: string; actorEmail: string; note?: string; ip?: string | null }) =>
  db.transaction(async (tx) => {
    const [item] = await tx.select().from(tables.moderationItems).where(eq(tables.moderationItems.id, a.itemId));
    if (!item) throw new Error("Not found");
    if (item.status !== "open") throw new Error(`Already ${item.status}`);
    const effects: string[] = [];
    if (a.decision === "taken_down") {
      if (item.projectId) {
        const off = await tx.update(tables.shares).set({ enabled: false }).where(and(eq(tables.shares.projectId, item.projectId), eq(tables.shares.enabled, true))).returning({ id: tables.shares.id });
        effects.push(`${off.length} share link(s) disabled`);
      }
      const renderId = item.refType === "render" ? item.refId : item.refType === "share" ? (await tx.select({ r: tables.shares.renderId }).from(tables.shares).where(eq(tables.shares.id, item.refId ?? "")))[0]?.r : null;
      if (renderId) {
        await tx.update(tables.renders).set({ meta: sql`${tables.renders.meta} || ${JSON.stringify({ takenDown: true, takenDownAt: new Date().toISOString() })}::jsonb` }).where(eq(tables.renders.id, renderId));
        effects.push(`render ${renderId} taken down`);
      }
      if (item.refType === "asset" && item.refId) {
        await tx.update(tables.assets).set({ meta: sql`${tables.assets.meta} || '{"takenDown":true}'::jsonb` }).where(eq(tables.assets.id, item.refId));
        effects.push(`asset ${item.refId} taken down`);
      }
    }
    await tx.update(tables.moderationItems).set({ status: a.decision, resolvedBy: a.actorId, resolvedAt: new Date() }).where(eq(tables.moderationItems.id, a.itemId));
    await audit(tx, { actorId: a.actorId, actorEmail: a.actorEmail, action: `moderation.${a.decision}`, targetType: item.refType ?? item.kind, targetId: item.refId ?? item.id, workspaceId: item.workspaceId, detail: { itemId: item.id, reason: item.reason, note: a.note ?? "", effects }, ip: a.ip });
    return { effects };
  });
