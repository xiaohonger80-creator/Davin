import { desc, eq, getDb, newId, tables } from "@kvaos/db";
import { applyOps, checkComposition, qcPassed, type CompositionDoc, type EditOp, type QcFacts, type QcFinding, type VisualFinding } from "@kvaos/shared";
import { latestComposition, saveComposition } from "../project";
import { checkEntityConsent, getEntity } from "../gen/entities";
import { recordModelOutcome } from "../memory";

/**
 * QC Reviewer + auto-fix loop (master prompt §11, Phase 5 step 8). Facts the rules need are gathered here:
 * asset provenance and licences, consent of real people, the mix loudness and visual findings (both through
 * injectable measurers, so the worker renders and a vision checker can be swapped or mocked).
 */

export type QcDeps = {
  /** Loudness of the rendered mix (worker ebur128). Omit to skip the measured part of the loudness rule. */
  measureLoudness?: (projectId: string, doc: CompositionDoc) => Promise<{ integratedLufs: number; truePeakDb: number } | null>;
  /** Visual problems on sampled stills (faces, hands, garbled text, identity drift, flicker). */
  vision?: (projectId: string, doc: CompositionDoc) => Promise<VisualFinding[]>;
  /** Regenerates the clip behind a finding; returns the new src ("asset:<path>") and the model used. */
  regenerate?: (projectId: string, finding: QcFinding, doc: CompositionDoc) => Promise<{ src: string; modelId?: string } | null>;
};

export type QcOptions = {
  workspaceId: string;
  rules?: string[];
  targetDurationSec?: number;
  ctaText?: string;
  ctaWords?: string[];
  voiceWords?: QcFacts["voiceWords"];
  /** Extra visual findings from a reviewer (e.g. Davin looking at stills in operator mode). */
  visual?: VisualFinding[];
};

const srcsOf = (doc: CompositionDoc) => new Set([...doc.tracks.flatMap((t) => t.layers.map((l) => l.src)), ...doc.audio.flatMap((a) => a.clips.map((c) => c.src))].filter((s): s is string => Boolean(s)));

export const gatherFacts = async (projectId: string, doc: CompositionDoc, o: QcOptions, deps: QcDeps): Promise<QcFacts> => {
  const db = await getDb();
  const rows = await db.select().from(tables.assets).where(eq(tables.assets.projectId, projectId));
  const used = srcsOf(doc);
  const assets: NonNullable<QcFacts["assets"]> = {};
  const entityIds = new Set<string>();
  for (const a of rows) {
    const src = `asset:${a.path}`;
    if (!used.has(src) && !used.has(a.id)) continue;
    const prov = (a.provenance ?? {}) as { model?: string; entities?: string[] };
    const meta = (a.meta ?? {}) as { generated?: boolean; licence?: string };
    assets[src] = { generated: Boolean(meta.generated || prov.model), model: prov.model, licence: meta.licence, kind: a.kind, entities: prov.entities };
    for (const e of prov.entities ?? []) entityIds.add(e);
  }
  const consentMissing: NonNullable<QcFacts["consentMissing"]> = [];
  for (const id of entityIds) {
    const e = await getEntity(id, o.workspaceId);
    if (!e?.personBased) continue;
    const c = await checkEntityConsent(id, o.workspaceId);
    if (!c.ok) consentMissing.push({ entityId: id, name: e.name });
  }
  const visual = [...(o.visual ?? []), ...(deps.vision ? await deps.vision(projectId, doc) : [])];
  const loudness = deps.measureLoudness ? await deps.measureLoudness(projectId, doc).catch(() => null) : null;
  return { targetDurationSec: o.targetDurationSec, assets, consentMissing, visual, loudness: loudness ?? undefined, voiceWords: o.voiceWords, ctaText: o.ctaText, ctaWords: o.ctaWords };
};

export const runQc = async (projectId: string, o: QcOptions, deps: QcDeps = {}) => {
  const cur = await latestComposition(projectId);
  if (!cur) throw new Error("Project has no composition");
  const doc = cur.doc as CompositionDoc;
  const facts = await gatherFacts(projectId, doc, o, deps);
  return { version: cur.version, doc, facts, findings: checkComposition(doc, facts, o.rules) };
};

export type QcReport = {
  id: string;
  passed: boolean;
  loops: number;
  version: number;
  findings: QcFinding[];
  fixed: { rule: string; summary: string; loop: number }[];
  measured: { loudness?: QcFacts["loudness"] };
};

/**
 * Check → fix everything that can be fixed → check again, at most `maxLoops` (2) fix rounds. Edit fixes of one
 * round are saved as ONE undoable version ("QC auto-fix: …"). Regenerations replace the clip's src. Whatever is
 * left (blockers such as missing consent, manual fixes) is reported to the user with its timestamp.
 */
export const qcAndFix = async (projectId: string, o: QcOptions & { maxLoops?: number; autoFix?: boolean }, deps: QcDeps = {}): Promise<QcReport> => {
  const maxLoops = Math.min(2, o.maxLoops ?? 2);
  const fixed: QcReport["fixed"] = [];
  const badModels = new Set<string>();
  let r = await runQc(projectId, o, deps);
  let loops = 0;
  // Reviewer findings apply to the first pass only: after a fix the clip they described is gone.
  const later: QcOptions = { ...o, visual: [] };
  while (o.autoFix !== false && loops < maxLoops && !qcPassed(r.findings)) {
    const ops: EditOp[] = [];
    const summaries: string[] = [];
    let doc = r.doc;
    for (const f of r.findings) {
      if (f.fix?.kind === "ops") {
        // Apply one by one so a fix that no longer fits (e.g. its layer was replaced) is skipped, not fatal.
        try {
          doc = applyOps(doc, f.fix.ops).doc;
          ops.push(...f.fix.ops);
          summaries.push(f.fix.summary);
          fixed.push({ rule: f.rule, summary: f.fix.summary, loop: loops + 1 });
        } catch {
          /* leave it in the report */
        }
      } else if (f.fix?.kind === "regenerate" && deps.regenerate) {
        const model = r.facts.assets?.[f.fix.src]?.model;
        if (model) badModels.add(model);
        const out = await deps.regenerate(projectId, f, doc).catch(() => null);
        if (!out) continue;
        const op: EditOp = { op: "update", id: f.fix.layerId, patch: { src: out.src } };
        try {
          doc = applyOps(doc, [op]).doc;
          ops.push(op);
          const s = `Regenerated ${f.fix.layerId} (${f.fix.reason})`;
          summaries.push(s);
          fixed.push({ rule: f.rule, summary: s, loop: loops + 1 });
        } catch {
          /* layer gone */
        }
      }
    }
    if (!ops.length) break;
    await saveComposition(projectId, doc, "qc_reviewer", `QC auto-fix: ${summaries.join("; ")}`.slice(0, 300), { ops });
    loops += 1;
    r = await runQc(projectId, later, deps);
  }
  const passed = qcPassed(r.findings);
  // Skill memory: models whose clips QC rejected lose a little, the ones in a passing cut gain a little.
  for (const m of badModels) await recordModelOutcome(o.workspaceId, m, false, "QC visual defect").catch(() => {});
  if (passed) for (const m of new Set(Object.values(r.facts.assets ?? {}).map((a) => a.model).filter((x): x is string => Boolean(x)))) if (!badModels.has(m)) await recordModelOutcome(o.workspaceId, m, true, "QC passed").catch(() => {});
  const id = newId("qc");
  const db = await getDb();
  await db.insert(tables.qcReports).values({ id, projectId, version: r.version, rules: o.rules ?? [], findings: r.findings, fixed, loops, passed, measured: { loudness: r.facts.loudness } });
  return { id, passed, loops, version: r.version, findings: r.findings, fixed, measured: { loudness: r.facts.loudness } };
};

export const qcReports = async (projectId: string, limit = 10) =>
  (await getDb()).select().from(tables.qcReports).where(eq(tables.qcReports.projectId, projectId)).orderBy(desc(tables.qcReports.createdAt)).limit(limit);
