import { and, desc, eq, getDb, lte, ne, newId, tables } from "@kvaos/db";
import { isCssColor, type CompositionDoc, type Layer } from "@kvaos/shared";
import { cosine, embed } from "./memory";
import { isFlagOn } from "./platform/flags";

/**
 * Davin learns from finished videos — its own, the user's, and those that outside AI agents (Claude, ChatGPT,
 * Gemini, Groq-hosted models, Cursor…) build through this site's MCP server.
 *
 * This is not model training: no model is trained or fine-tuned, and no outside model's text is copied into Davin.
 * When a render finishes we keep a *lesson*: how the video was built (format, pacing, shots, captions, motion,
 * audio, colours, plus a skeleton with every text and media file removed), who built it, and how well it did
 * (render tier, QC, delivery, client approval). When Davin plans a new video it recalls the best matching lessons
 * and can open a skeleton to reuse a structure that worked.
 *
 * Privacy: a workspace's lessons are visible to its own Davin. Other workspaces see them only when the owner opts in
 * (Settings → What Davin learned), and then only the structure and skeleton — never the title, brief, texts or media.
 */

/* ---------------- who built it ---------------- */

export const AGENT_FAMILIES = ["claude", "chatgpt", "gemini", "groq", "cursor", "agent"] as const;
export type Source = "davin" | "user" | "template" | (typeof AGENT_FAMILIES)[number];

/** MCP clientInfo.name → a family name people recognise. */
export const agentFamily = (clientName?: string | null): (typeof AGENT_FAMILIES)[number] => {
  const n = (clientName ?? "").toLowerCase();
  if (/claude|anthropic/.test(n)) return "claude";
  if (/openai|chatgpt|gpt|codex/.test(n)) return "chatgpt";
  if (/gemini|google|bard|vertex/.test(n)) return "gemini";
  if (/groq|llama|mixtral|qwen|deepseek/.test(n)) return "groq";
  if (/cursor/.test(n)) return "cursor";
  return "agent";
};

/** The `createdBy` value for a composition version written by an outside agent over MCP. */
export const mcpAuthor = (clientName?: string | null) => {
  const raw = (clientName ?? "").replace(/[^\w.@ -]/g, "").trim().slice(0, 40);
  return `mcp:${agentFamily(raw)}${raw ? `:${raw}` : ""}`;
};

/** createdBy → { source, client }. Seeds and templates are "template"; QC auto-fixes belong to Davin. */
export const authorOf = (createdBy: string): { source: Source | null; client?: string } => {
  if (createdBy === "davin" || createdBy === "qc_reviewer") return { source: "davin" };
  if (createdBy === "user") return { source: "user" };
  if (createdBy === "seed") return { source: "template" };
  if (createdBy === "mcp") return { source: "agent" };
  if (createdBy.startsWith("mcp:")) {
    const [, fam, ...rest] = createdBy.split(":");
    return { source: (AGENT_FAMILIES as readonly string[]).includes(fam!) ? (fam as Source) : "agent", client: rest.join(":") || undefined };
  }
  return { source: null }; // tests, scripts
};

/* ---------------- how it was built ---------------- */

export type Structure = {
  aspect: string;
  width: number;
  height: number;
  fps: number;
  durationSec: number;
  background?: string;
  layers: Record<string, number>;
  components: string[];
  shots: number;
  avgShotSec: number | null;
  textLayers: number;
  charsPerSec: number;
  captions: { count: number; position: "top" | "middle" | "bottom" | null; fontSize?: number; color?: string; background?: string };
  hook: { firstSecTypes: string[]; textBy2s: boolean; motionBy1s: boolean };
  motion: { enter: Record<string, number>; keyframed: number; effects: number; luts: string[] };
  audio: { voice: boolean; music: boolean; sfx: number; musicGainDb?: number; ducking: boolean };
  palette: string[];
  codeLayers: number;
};

export const aspectOf = (w: number, h: number) => {
  const r = w / h;
  if (Math.abs(r - 9 / 16) < 0.02) return "9:16";
  if (Math.abs(r - 16 / 9) < 0.02) return "16:9";
  if (Math.abs(r - 1) < 0.02) return "1:1";
  if (Math.abs(r - 4 / 5) < 0.02) return "4:5";
  return `${w}x${h}`;
};

const COLOUR_KEY = /colou?rs?$|fill|background|^bg$|glow|stroke|border|accent/i;
const TEXT_KEY = /text|title|subtitle|label|caption|words?|lines?|items?|body|cta|name|heading|quote|value/i;

const textOf = (l: Layer): string => {
  const out: string[] = [];
  const walk = (v: unknown, key = "") => {
    if (typeof v === "string") { if (TEXT_KEY.test(key) && !(COLOUR_KEY.test(key) && isCssColor(v))) out.push(v); }
    else if (Array.isArray(v)) v.forEach((x) => walk(x, key));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  walk(l.props ?? {});
  return out.join(" ");
};

const coloursOf = (doc: CompositionDoc): string[] => {
  const seen = new Map<string, number>();
  const add = (c: unknown) => { if (typeof c === "string" && isCssColor(c) && !/^(transparent|none)$/i.test(c)) seen.set(c.toUpperCase(), (seen.get(c.toUpperCase()) ?? 0) + 1); };
  add(doc.background);
  const walk = (v: unknown, key = "") => {
    if (typeof v === "string") { if (COLOUR_KEY.test(key)) add(v); }
    else if (Array.isArray(v)) v.forEach((x) => walk(x, key));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  for (const t of doc.tracks) for (const l of t.layers) walk(l.props ?? {});
  return [...seen.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([c]) => c);
};

export const describeStructure = (doc: CompositionDoc): Structure => {
  const all = doc.tracks.filter((t) => !t.hidden).flatMap((t) => t.layers.filter((l) => !l.hidden));
  const layers: Record<string, number> = {};
  for (const l of all) layers[l.type] = (layers[l.type] ?? 0) + 1;
  const components = [...new Set(all.filter((l) => l.component).map((l) => (l.component!.startsWith("builtin:") ? l.component!.slice(8) : "custom")))].sort();
  const media = all.filter((l) => l.type === "video" || l.type === "image").sort((a, b) => a.startSec - b.startSec);
  const shotsSrc = media.length ? media : all.filter((l) => l.type === "code" || l.type === "gradient");
  const caps = all.filter((l) => l.type === "caption");
  const texts = all.filter((l) => l.type === "text" || l.type === "code" || l.type === "caption");
  const chars = texts.reduce((s, l) => s + textOf(l).length, 0);
  const cap = caps[0];
  const capY = cap?.box ? (cap.box.y + cap.box.height / 2) / doc.height : null;
  const prop = (l: Layer | undefined, k: string) => (l?.props as Record<string, unknown> | undefined)?.[k];
  const enter: Record<string, number> = {};
  for (const l of all) if (l.enter && l.enter.type !== "none") enter[l.enter.type] = (enter[l.enter.type] ?? 0) + 1;
  const first = all.filter((l) => l.startSec < 1);
  const music = doc.audio.find((a) => a.kind === "music" && !a.muted && a.clips.length);
  return {
    aspect: aspectOf(doc.width, doc.height),
    width: doc.width,
    height: doc.height,
    fps: doc.fps,
    durationSec: Math.round(doc.durationSec * 10) / 10,
    background: doc.background,
    layers,
    components,
    shots: shotsSrc.length,
    avgShotSec: shotsSrc.length ? Math.round((shotsSrc.reduce((s, l) => s + l.durationSec, 0) / shotsSrc.length) * 10) / 10 : null,
    textLayers: all.filter((l) => l.type === "text").length,
    charsPerSec: Math.round((chars / Math.max(1, doc.durationSec)) * 10) / 10,
    captions: {
      count: caps.length,
      position: capY === null ? (caps.length ? "bottom" : null) : capY < 0.34 ? "top" : capY > 0.66 ? "bottom" : "middle",
      fontSize: typeof prop(cap, "fontSize") === "number" ? (prop(cap, "fontSize") as number) : undefined,
      color: isCssColor(prop(cap, "color")) ? (prop(cap, "color") as string) : undefined,
      background: isCssColor(prop(cap, "background")) ? (prop(cap, "background") as string) : undefined,
    },
    hook: {
      firstSecTypes: [...new Set(first.map((l) => (l.component?.startsWith("builtin:") ? l.component.slice(8) : l.type)))].slice(0, 5),
      textBy2s: all.some((l) => (l.type === "text" || l.type === "code" || l.type === "caption") && l.startSec < 2),
      motionBy1s: first.some((l) => (l.enter && l.enter.type !== "none") || l.keyframes || l.type === "video"),
    },
    motion: {
      enter,
      keyframed: all.filter((l) => l.keyframes && Object.keys(l.keyframes).length).length,
      effects: all.reduce((s, l) => s + (l.effects?.length ?? 0), 0),
      luts: [...new Set(all.filter((l) => l.lut).map((l) => l.lut!.name))],
    },
    audio: {
      voice: doc.audio.some((a) => a.kind === "voice" && !a.muted && a.clips.length > 0),
      music: !!music,
      sfx: doc.audio.filter((a) => a.kind === "sfx").reduce((s, a) => s + a.clips.length, 0),
      musicGainDb: music?.gainDb,
      ducking: doc.audio.some((a) => !!a.duckUnder),
    },
    palette: coloursOf(doc),
    codeLayers: all.filter((l) => l.component && !l.component.startsWith("builtin:")).length,
  };
};

const STYLE_KEY = /^(align|textAlign|position|fontFamily|font|weight|fontWeight|style|preset|variant|mode|direction|easing|layout|shape|icon|fit|anchor|transition)$/;

/**
 * The composition with everything personal removed: texts become ⟨text:N⟩, media become ⟨video⟩/⟨image⟩/⟨voice⟩…,
 * title, evidence and marker labels are dropped. Timing, boxes, motion, colours and component names stay — that is
 * the part worth learning.
 */
export const skeleton = (doc: CompositionDoc): Record<string, unknown> => {
  const scrub = (v: unknown, key = ""): unknown => {
    if (typeof v === "string") {
      if (COLOUR_KEY.test(key) && isCssColor(v)) return v;
      if (STYLE_KEY.test(key) && v.length <= 40 && /^[\w .,-]+$/.test(v)) return v;
      return `⟨text:${[...v].length}⟩`;
    }
    if (Array.isArray(v)) return v.map((x) => scrub(x, key));
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, scrub(x, k)]));
    return v;
  };
  return {
    width: doc.width,
    height: doc.height,
    fps: doc.fps,
    durationSec: doc.durationSec,
    background: isCssColor(doc.background) ? doc.background : undefined,
    tracks: doc.tracks.map((t) => ({
      id: t.id,
      layers: t.layers.filter((l) => !l.hidden).map((l) => {
        const { src, name, label, props, ...rest } = l;
        void name; void label;
        return { ...rest, ...(src ? { src: `⟨${l.type}⟩` } : {}), ...(props ? { props: scrub(props) } : {}) };
      }),
    })),
    audio: doc.audio.map((a) => ({ kind: a.kind, gainDb: a.gainDb, duckUnder: a.duckUnder, duckDb: a.duckDb, clips: a.clips.map((c) => ({ startSec: c.startSec, durationSec: c.durationSec, gainDb: c.gainDb, fadeInSec: c.fadeInSec, fadeOutSec: c.fadeOutSec, src: `⟨${a.kind}⟩` })) })),
  };
};

/** One line Davin can read. */
export const describeLesson = (s: Structure) => {
  const bits = [
    `${s.aspect} · ${s.durationSec}s @ ${s.fps}fps`,
    s.shots ? `${s.shots} shots, avg ${s.avgShotSec}s` : "no media shots",
    s.components.length ? `templates ${s.components.join("/")}` : "",
    s.captions.count ? `captions ${s.captions.position}${s.captions.fontSize ? ` ${s.captions.fontSize}px` : ""}${s.captions.color ? ` ${s.captions.color}` : ""}${s.captions.background ? ` on ${s.captions.background}` : ""}` : "no captions",
    `text ${s.charsPerSec} chars/s`,
    `hook: ${s.hook.firstSecTypes.join("+") || "—"}${s.hook.textBy2s ? ", text by 2s" : ""}${s.hook.motionBy1s ? ", motion by 1s" : ""}`,
    Object.keys(s.motion.enter).length ? `enter ${Object.entries(s.motion.enter).map(([k, n]) => `${k}×${n}`).join(" ")}` : "",
    s.motion.luts.length ? `look ${s.motion.luts.join("/")}` : "",
    [s.audio.voice ? "voice" : "", s.audio.music ? `music${s.audio.musicGainDb !== undefined ? ` ${s.audio.musicGainDb}dB` : ""}${s.audio.ducking ? " ducked" : ""}` : "", s.audio.sfx ? `${s.audio.sfx} sfx` : ""].filter(Boolean).join(", ") || "silent",
    s.palette.length ? `colours ${s.palette.slice(0, 4).join(" ")}` : "",
  ];
  return bits.filter(Boolean).join(" · ");
};

/* ---------------- how well it did ---------------- */

export type Signals = { tier?: string; qc?: "passed" | "failed"; delivered?: boolean; approvals?: number; changes?: number; planApproved?: boolean };
const TIER_POINTS: Record<string, number> = { draft: 1, social: 2, hd_pro: 3, uhd: 3, uhd_hfr: 3 };
const tierRank = (t?: string) => (t ? TIER_POINTS[t] ?? 1 : 0);

export const scoreOf = (s: Signals) =>
  tierRank(s.tier) +
  (s.qc === "passed" ? 1 : s.qc === "failed" ? -1 : 0) +
  (s.delivered ? 1 : 0) +
  Math.min(2, s.approvals ?? 0) * 3 -
  Math.min(2, s.changes ?? 0) +
  (s.planApproved ? 0.5 : 0);

/* ---------------- recording ---------------- */

/** Who did how much up to `version`: whole-document writes weigh 5, an edit weighs its number of changes. */
const contributorsOf = async (projectId: string, version: number) => {
  const db = await getDb();
  const rows = await db
    .select({ createdBy: tables.compositions.createdBy, diff: tables.compositions.diff })
    .from(tables.compositions)
    .where(and(eq(tables.compositions.projectId, projectId), lte(tables.compositions.version, version)));
  const weight: Record<string, number> = {};
  const clients: Record<string, string> = {};
  for (const r of rows) {
    const a = authorOf(r.createdBy);
    if (!a.source) continue;
    const changes = (r.diff as { changes?: unknown[] } | null)?.changes;
    weight[a.source] = (weight[a.source] ?? 0) + (Array.isArray(changes) ? Math.max(1, changes.length) : 5);
    if (a.client) clients[a.source] = a.client;
  }
  const ranked = Object.entries(weight).filter(([s]) => s !== "template").sort((a, b) => b[1] - a[1]);
  const source = (ranked[0]?.[0] ?? (weight.template ? "template" : "user")) as Source;
  return { source, client: clients[source], contributors: weight };
};

/** Called when a render finishes: (re)writes the project's lesson from the rendered version. Never throws. */
export const learnFromRender = async (renderId: string) => {
  try {
    if (!(await isFlagOn("learning"))) return null;
    const db = await getDb();
    const [r] = await db.select().from(tables.renders).where(eq(tables.renders.id, renderId));
    if (!r || r.status !== "done") return null;
    const [p] = await db.select().from(tables.projects).where(eq(tables.projects.id, r.projectId));
    const [c] = await db.select().from(tables.compositions).where(and(eq(tables.compositions.projectId, r.projectId), eq(tables.compositions.version, r.compositionVersion)));
    if (!p || !c) return null;
    const doc = c.doc as CompositionDoc;
    const who = await contributorsOf(p.id, r.compositionVersion);
    if (who.source === "template" && Object.keys(who.contributors).length === 1) return null; // an untouched template teaches nothing new
    const structure = describeStructure(doc);
    const [qc] = await db.select().from(tables.qcReports).where(and(eq(tables.qcReports.projectId, p.id), eq(tables.qcReports.version, r.compositionVersion))).orderBy(desc(tables.qcReports.createdAt)).limit(1);
    const [plan] = await db.select().from(tables.plans).where(and(eq(tables.plans.projectId, p.id), eq(tables.plans.status, "approved"))).orderBy(desc(tables.plans.createdAt)).limit(1);
    const [ws] = await db.select({ share: tables.workspaces.shareLessons }).from(tables.workspaces).where(eq(tables.workspaces.id, p.workspaceId));
    const [cur] = await db.select().from(tables.lessons).where(eq(tables.lessons.projectId, p.id));
    const prev = (cur?.signals ?? {}) as Signals;
    // A delivery package may have been built before this (async) step ran: count it either way.
    const [dl] = await db.select({ id: tables.deliveries.id }).from(tables.deliveries).where(eq(tables.deliveries.projectId, p.id)).limit(1);
    const signals: Signals = {
      ...prev,
      delivered: prev.delivered || !!dl,
      tier: tierRank(r.tier) >= tierRank(prev.tier) ? r.tier : prev.tier,
      qc: qc ? (qc.passed ? "passed" : "failed") : prev.qc,
      planApproved: !!plan || prev.planApproved,
    };
    const planSummary = plan ? ((plan.plan as { summary_en?: string; summary_km?: string }).summary_en ?? (plan.plan as { summary_km?: string }).summary_km ?? "") : "";
    const topic = `${p.title}${planSummary ? ` — ${planSummary}` : ""}`.slice(0, 400);
    const summary = describeLesson(structure);
    const row = {
      workspaceId: p.workspaceId,
      projectId: p.id,
      version: r.compositionVersion,
      source: who.source,
      client: who.client ?? null,
      contributors: who.contributors,
      aspect: structure.aspect,
      durationSec: structure.durationSec,
      topic,
      structure,
      skeleton: skeleton(doc),
      signals,
      score: scoreOf(signals),
      embedding: embed(`${topic} ${summary}`),
      shared: ws?.share ?? false,
      updatedAt: new Date(),
    };
    if (cur) await db.update(tables.lessons).set(row).where(eq(tables.lessons.id, cur.id));
    else await db.insert(tables.lessons).values({ id: newId("les"), ...row });
    return { source: who.source, score: row.score };
  } catch {
    return null; // learning must never break a render
  }
};

/** A later outcome (delivered, client approved / asked for changes) moves the project's lesson score. */
export const bumpLesson = async (projectId: string, e: { delivered?: boolean; decision?: "approve" | "changes" }) => {
  try {
    const db = await getDb();
    const [cur] = await db.select().from(tables.lessons).where(eq(tables.lessons.projectId, projectId));
    if (!cur) return null;
    const s = { ...(cur.signals as Signals) };
    if (e.delivered) s.delivered = true;
    if (e.decision === "approve") s.approvals = (s.approvals ?? 0) + 1;
    if (e.decision === "changes") s.changes = (s.changes ?? 0) + 1;
    await db.update(tables.lessons).set({ signals: s, score: scoreOf(s), updatedAt: new Date() }).where(eq(tables.lessons.id, cur.id));
    return scoreOf(s);
  } catch {
    return null;
  }
};

/* ---------------- recalling ---------------- */

export type LessonView = { id: string; own: boolean; source: string; client?: string | null; aspect: string; durationSec: number; score: number; summary: string; topic?: string };

/**
 * The best lessons for a new video: this workspace's own first (ranked by topic similarity, score and format),
 * then shared lessons from workspaces that opted in (structure only). Excludes `excludeProjectId` (the current one).
 */
export const recallLessons = async (q: { workspaceId: string; query?: string; aspect?: string; limit?: number; excludeProjectId?: string; touch?: boolean }): Promise<LessonView[]> => {
  if (!(await isFlagOn("learning"))) return [];
  const db = await getDb();
  const L = tables.lessons;
  const own = await db.select().from(L).where(and(eq(L.workspaceId, q.workspaceId), eq(L.hidden, false))).orderBy(desc(L.score)).limit(300);
  const shared = await db.select().from(L).where(and(eq(L.shared, true), eq(L.hidden, false), ne(L.workspaceId, q.workspaceId))).orderBy(desc(L.score)).limit(300);
  const qe = q.query ? embed(q.query) : null;
  const rank = (r: (typeof own)[number], mine: boolean) =>
    (mine && qe && r.embedding ? cosine(qe, r.embedding as number[]) * 2 : 0) + r.score / 5 + (q.aspect && r.aspect === q.aspect ? 0.5 : 0) + (mine ? 0.3 : 0);
  const pool = [...own.map((r) => ({ r, mine: true })), ...shared.map((r) => ({ r, mine: false }))]
    .filter(({ r }) => r.projectId !== q.excludeProjectId && r.score > 0)
    .map((x) => ({ ...x, rank: rank(x.r, x.mine) }))
    .sort((a, b) => b.rank - a.rank)
    .slice(0, q.limit ?? 3);
  if (q.touch) for (const { r } of pool) await db.update(L).set({ uses: r.uses + 1 }).where(eq(L.id, r.id));
  return pool.map(({ r, mine }) => ({
    id: r.id,
    own: mine,
    source: r.source,
    client: mine ? r.client : undefined,
    aspect: r.aspect,
    durationSec: r.durationSec,
    score: Math.round(r.score * 10) / 10,
    summary: describeLesson(r.structure as Structure),
    ...(mine ? { topic: r.topic } : {}),
  }));
};

/** A lesson's skeleton and structure, if this workspace may see it (its own, or shared by an opted-in workspace). */
export const openLesson = async (workspaceId: string, id: string) => {
  const db = await getDb();
  const [r] = await db.select().from(tables.lessons).where(eq(tables.lessons.id, id));
  if (!r || r.hidden || (r.workspaceId !== workspaceId && !r.shared)) return null;
  const mine = r.workspaceId === workspaceId;
  return { id: r.id, own: mine, source: r.source, score: r.score, signals: r.signals, structure: r.structure, skeleton: r.skeleton, ...(mine ? { topic: r.topic } : {}) };
};

/** System-prompt section: what worked before, so Davin's first plan already uses it. */
export const lessonsContext = async (workspaceId: string, projectId: string, query: string) => {
  const rows = await recallLessons({ workspaceId, query, excludeProjectId: projectId, limit: 3 }).catch(() => []);
  if (!rows.length) return "";
  const who = (r: LessonView) => (r.source === "davin" ? "you (Davin)" : r.source === "user" ? "the user by hand" : r.source === "template" ? "a template" : `an outside AI agent (${r.source})`);
  const lines = rows.map((r) => `- [${r.id}] ${r.own ? `"${(r.topic ?? "").slice(0, 80)}" ` : "(shared) "}built by ${who(r)}, score ${r.score}: ${r.summary}`);
  return `\n\nLESSONS FROM FINISHED VIDEOS (what worked before; reuse the structure that fits, adapt the content; lesson_open shows a full skeleton)\n${lines.join("\n")}\n`;
};

/* ---------------- settings and admin ---------------- */

export const listLessons = async (workspaceId: string) => {
  const db = await getDb();
  return db.select().from(tables.lessons).where(eq(tables.lessons.workspaceId, workspaceId)).orderBy(desc(tables.lessons.score)).limit(200);
};

export const setShareLessons = async (workspaceId: string, on: boolean) => {
  const db = await getDb();
  await db.update(tables.workspaces).set({ shareLessons: on }).where(eq(tables.workspaces.id, workspaceId));
  await db.update(tables.lessons).set({ shared: on }).where(eq(tables.lessons.workspaceId, workspaceId));
};

export const forgetLesson = async (workspaceId: string, id: string) => {
  const db = await getDb();
  const r = await db.delete(tables.lessons).where(and(eq(tables.lessons.workspaceId, workspaceId), eq(tables.lessons.id, id))).returning({ id: tables.lessons.id });
  return r.length > 0;
};

/** Admin: hide a shared lesson from everyone (e.g. it came from a video that was taken down). */
export const hideLesson = async (id: string, hidden: boolean) => {
  await (await getDb()).update(tables.lessons).set({ hidden }).where(eq(tables.lessons.id, id));
};

export const learningStats = async () => {
  const db = await getDb();
  const rows = await db.select({ source: tables.lessons.source, score: tables.lessons.score, shared: tables.lessons.shared, hidden: tables.lessons.hidden }).from(tables.lessons);
  const by: Record<string, { n: number; avgScore: number; shared: number }> = {};
  for (const r of rows) {
    const b = (by[r.source] ??= { n: 0, avgScore: 0, shared: 0 });
    b.avgScore = (b.avgScore * b.n + r.score) / (b.n + 1);
    b.n += 1;
    if (r.shared && !r.hidden) b.shared += 1;
  }
  return by;
};
