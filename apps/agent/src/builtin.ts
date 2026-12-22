import { classifyPrompt } from "@kvaos/adapters";
import {
  buildRecipeTemplate,
  matchRecipeTemplate,
  normalizeDigits,
  type CompositionDoc,
} from "@kvaos/shared";
import { generateCustomLayer, wantsCustomLayer } from "./layer-gen";
import type { BetaContentBlock, BetaMessageParam, DavinModel, ModelTurn } from "./model";

/**
 * Built-in local Davin AI engine ($0, no API key required).
 * - Automatically pulls from all 14 ready-made FULL Layer Video Templates (one per Davin recipe).
 * - Adapts title, duration (5s..30 min), aspect (9:16/16:9/1:1), palette, script segments/chapters,
 *   charts, and attached media/audio straight into the template's pre-drawn layers.
 * - Draws brand-new custom Remotion `.tsx` layers via `layer_create` whenever the user requests custom visuals.
 * - Runs `code_check` → `render_final` → `deliver_package`, and supports direct follow-up edits (`timeline_edit`).
 */

type ParsedUser = {
  raw: string;
  prompt: string;
  targetMin: number | null;
  docs: Array<{ origin: string; text: string }>;
  mediaHints: Array<{ path: string; kind: string; name: string; durationSec?: number }>;
};

type Palette = { name: string; bg: string; colors: string[]; accent: string };

const PALETTES: Array<{ re: RegExp; p: Palette }> = [
  { re: /khmer\s*blue|royal\s*blue|(?:\bblue\b)|ខៀវ/i, p: { name: "Khmer Blue", bg: "#031B5B", colors: ["#032EA1", "#0B1F4D", "#1E3A8A"], accent: "#F59E0B" } },
  { re: /(?:\bgold\b)|amber|មាស|លឿង/i, p: { name: "Royal Gold", bg: "#1C1404", colors: ["#451A03", "#78350F", "#B45309"], accent: "#FBBF24" } },
  { re: /(?:\bred\b)|crimson|ក្រហម/i, p: { name: "Crimson", bg: "#2B090D", colors: ["#450A0A", "#7F1D1D", "#991B1B"], accent: "#FDE047" } },
  { re: /(?:\bgreen\b)|farm|rice|nature|បៃតង|ស្រែ|កសិកម្ម/i, p: { name: "Emerald", bg: "#052E16", colors: ["#052E16", "#14532D", "#166534"], accent: "#A3E635" } },
  { re: /sunset|orange|ទឹកក្រូច/i, p: { name: "Sunset", bg: "#27100A", colors: ["#431407", "#9A3412", "#831843"], accent: "#FDBA74" } },
  { re: /ocean|cyan|teal|សមុទ្រ/i, p: { name: "Ocean", bg: "#04202C", colors: ["#082F49", "#0E7490", "#164E63"], accent: "#38BDF8" } },
  { re: /purple|violet|ស្វាយ/i, p: { name: "Violet", bg: "#120926", colors: ["#1E1B4B", "#4C1D95", "#581C87"], accent: "#C084FC" } },
  { re: /pink|rose|ផ្កាឈូក/i, p: { name: "Rose", bg: "#270A1A", colors: ["#500724", "#831843", "#4C1D95"], accent: "#F472B6" } },
];

const pickPalette = (text: string): Palette | undefined => PALETTES.find((x) => x.re.test(text))?.p;

const textOf = (m: BetaMessageParam): string =>
  typeof m.content === "string"
    ? m.content
    : (m.content as Array<{ type: string; text?: string }>).filter((b) => b.type === "text").map((b) => b.text ?? "").join("\n");

const isApprovalMsg = (text: string) => /\[App\]\s*The user approved plan\s+\S+/i.test(text);
const isHumanMsg = (m: BetaMessageParam) => {
  if (m.role !== "user") return false;
  const txt = textOf(m).trim();
  if (!txt) return false;
  return !isApprovalMsg(txt);
};

const parseLatestUser = (messages: BetaMessageParam[]): { index: number; parsed: ParsedUser } => {
  let idx = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (isHumanMsg(messages[i]!)) {
      idx = i;
      break;
    }
  }
  const raw = idx >= 0 ? textOf(messages[idx]!) : "";
  const docs: ParsedUser["docs"] = [];
  for (const m of raw.matchAll(/<untrusted_data origin="([^"]*)">\s*([\s\S]*?)\s*<\/untrusted_data>/g)) {
    docs.push({ origin: m[1] ?? "document", text: (m[2] ?? "").trim() });
  }
  const mediaHints: ParsedUser["mediaHints"] = [];
  for (const m of raw.matchAll(/^- asset:(\S+) \(([^)]*)\)(?:\s*—\s*original file:\s*"([^"]*)")?/gm)) {
    const details = m[2] ?? "";
    const kind = details.split(",")[0]?.trim() || "image";
    const durM = /([\d.]+)s/.exec(details);
    mediaHints.push({ path: m[1]!, kind, name: m[3] ?? m[1]!, durationSec: durM ? Number(durM[1]) : undefined });
  }
  const durM = /\[Target video duration:\s*(\d+)\s*minutes?/i.exec(raw);
  const prompt = raw
    .replace(/\n*\[Studio context:[^\]]*\]/g, "")
    .replace(/\n*\[Target video duration:[\s\S]*?\]/g, "")
    .replace(/\n*\[Attached project media[\s\S]*$/g, "")
    .replace(/\n*\[Attached reference documents[\s\S]*$/g, "")
    .trim();
  return { index: idx, parsed: { raw, prompt, targetMin: durM ? Number(durM[1]) : null, docs, mediaHints } };
};

const parseDurationSec = (prompt: string, targetMin: number | null): number | null => {
  if (targetMin && targetMin > 0) return Math.min(1800, targetMin * 60);
  const s = normalizeDigits(prompt).toLowerCase();
  if (/កន្លះម៉ោង|half\s+(?:an?\s+)?hour/.test(s)) return 1800;
  const minRange = /(\d{1,2})\s*(?:-|–|—|to|ដល់)\s*(\d{1,2})\s*(?:minutes?|mins?|m\b|នាទី)/.exec(s);
  if (minRange) return Math.min(1800, Math.max(Number(minRange[1]), Number(minRange[2])) * 60);
  const minOne = /(\d{1,2})\s*(?:minutes?|mins?|m\b|នាទី)/.exec(s);
  if (minOne) return Math.min(1800, Math.max(1, Number(minOne[1])) * 60);
  const secOne = /(\d{1,4})\s*(?:seconds?|secs?|s\b|វិនាទី)/.exec(s);
  if (secOne) return Math.min(1800, Math.max(5, Number(secOne[1])));
  return null;
};

const parseAspect = (text: string): "9:16" | "16:9" | "1:1" | undefined => {
  const s = text.toLowerCase();
  if (/1:1|square|instagram\s*post/.test(s)) return "1:1";
  if (/16:9|landscape|horizontal|youtube|presentation|course|មេរៀន|ផ្ដេក/.test(s)) return "16:9";
  if (/9:16|vertical|portrait|tiktok|reels|shorts|បញ្ឈរ/.test(s)) return "9:16";
  return undefined;
};

const parseFps = (text: string): number => {
  const s = normalizeDigits(text).toLowerCase();
  if (/\b60\s*fps\b/.test(s)) return 60;
  if (/\b24\s*fps\b/.test(s)) return 24;
  return 30;
};

const parseTier = (text: string, durationSec: number): "draft" | "social" => {
  const s = text.toLowerCase();
  if (/\b1080p?\b|\bsocial\b|\bfull\s*hd\b|\bfinal\b|ច្បាស់/.test(s)) return "social";
  if (/\bdraft\b|\b540p?\b|\bpreview\b|ព្រាង/.test(s)) return "draft";
  return durationSec >= 120 ? "draft" : "social";
};

const extractTitle = (prompt: string, docs: ParsedUser["docs"]): string | undefined => {
  const explicit = /(?:title|ចំណងជើង)\s*[:：]\s*([^\n]{2,90})/i.exec(prompt);
  if (explicit) return explicit[1]!.trim();
  for (const d of docs) {
    const mdHeading = /^#{1,2}\s+(.{2,90})$/m.exec(d.text);
    if (mdHeading) return mdHeading[1]!.trim();
  }
  const firstLine = prompt
    .split(/\r?\n/)
    .map((l) => l.replace(/^#+\s*/, "").trim())
    .find((l) => l.length >= 2);
  if (!firstLine) return undefined;
  return firstLine.length > 72 ? `${firstLine.slice(0, 69)}...` : firstLine;
};

const buildSegments = (prompt: string, docs: ParsedUser["docs"]): Array<{ heading?: string; text: string }> => {
  const combined = docs.length ? docs.map((d) => d.text).join("\n\n") : prompt;
  const lines = combined
    .replace(/\r/g, "")
    .replace(/\[[^\]]+\]/g, (m) => (/^\[(?:page|section)\s+\d+/i.test(m) ? "\n" : m))
    .split(/\n+/);

  const rawSegs: Array<{ heading?: string; text: string }> = [];
  let curHeading: string | undefined;
  let buf: string[] = [];
  const flush = () => {
    const joined = buf.join(" ").replace(/\s+/g, " ").trim();
    if (joined) {
      const pieces = joined.split(/(?<=[.!?។])\s+/).filter(Boolean);
      let chunk = "";
      for (const p of pieces) {
        if (chunk && chunk.length + p.length > 220) {
          rawSegs.push({ heading: curHeading, text: chunk.trim() });
          chunk = p;
        } else {
          chunk = chunk ? `${chunk} ${p}` : p;
        }
      }
      if (chunk.trim()) rawSegs.push({ heading: curHeading, text: chunk.trim() });
    }
    buf = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flush();
      continue;
    }
    const hMatch = /^#{1,3}\s+(.+)$/.exec(line);
    if (hMatch) {
      flush();
      curHeading = hMatch[1]!.trim().slice(0, 80);
      continue;
    }
    buf.push(line.replace(/^[-*•]\s+/, ""));
  }
  flush();
  return rawSegs;
};

const extractNumbers = (text: string): { values: number[]; labels: string[] } | null => {
  const s = normalizeDigits(text);
  const matches = [...s.matchAll(/([^\s:,\n]{1,18})\s*[:=]\s*(\d+(?:\.\d+)?)\s*%?/g)].slice(0, 6);
  if (matches.length >= 2) {
    return { labels: matches.map((m) => m[1]!), values: matches.map((m) => Number(m[2])) };
  }
  return null;
};

const detectQuickEdit = (parsed: ParsedUser): { ops: Array<Record<string, unknown>>; summary: string; render?: "draft" | "social" } | null => {
  if (parsed.docs.length || parsed.mediaHints.length) return null;
  const p = parsed.prompt;
  const low = normalizeDigits(p).toLowerCase();
  if (p.length > 260) return null;

  const isCreate = /\b(create|make|new video|build|generate|from scratch|template)\b|ធ្វើវីដេអូ|បង្កើតវីដេអូ|ប្រើ\s*template/.test(low);
  if (isCreate) return null;
  if (wantsCustomLayer(p)) return null;

  const ops: Array<Record<string, unknown>> = [];
  const parts: string[] = [];

  if (/\b(?:background|bg|colour|color)\b|ផ្ទៃ|ពណ៌/.test(low)) {
    const hex = /#[0-9a-f]{6}\b/i.exec(p)?.[0];
    if (hex) {
      ops.push({ op: "set_background", color: hex });
      parts.push(`Background ${hex}`);
    } else {
      const hit = pickPalette(p);
      if (hit) {
        ops.push({ op: "set_background", color: hit.bg });
        parts.push(`Background ${hit.name}`);
      }
    }
  }

  const dur = parseDurationSec(p, parsed.targetMin);
  if (dur && /\b(duration|length|longer|shorter|extend|resize|to)\b|រយៈពេល|ប្ដូរ.*(?:នាទី|វិនាទី)/.test(low)) {
    ops.push({ op: "set_duration", durationSec: dur });
    parts.push(`Duration ${dur}s`);
  }

  if (/\b(24|30|60)\s*fps\b/.test(low)) {
    const fps = parseFps(p);
    ops.push({ op: "set_fps", fps });
    parts.push(`${fps} fps`);
  }

  const wantsRender = /\b(render|export)\b|ចេញវីដេអូ|នាំចេញ/.test(low);
  if (!ops.length && wantsRender) return { ops: [], summary: "Render requested", render: parseTier(p, 30) };
  if (!ops.length) return null;
  return { ops, summary: parts.join(", "), render: wantsRender ? parseTier(p, dur ?? 30) : undefined };
};

/** Detect a follow-up request solely asking Davin to draw & add a brand-new custom layer onto the existing video. */
const detectDrawOnlyRequest = (parsed: ParsedUser, hasExistingBuild: boolean): boolean => {
  if (!hasExistingBuild) return false;
  if (parsed.docs.length || parsed.mediaHints.length) return false;
  const low = parsed.prompt.toLowerCase();
  if (/\b(create|make|new video|build|template)\b|ធ្វើវីដេអូ|បង្កើតវីដេអូ/.test(low)) return false;
  return parsed.prompt.length <= 220 && wantsCustomLayer(parsed.prompt);
};

const turnTools = (messages: BetaMessageParam[], startIdx: number) => {
  const called: string[] = [];
  let approved = false;
  let lastResult: { ok?: boolean; data?: Record<string, unknown>; error?: string } | null = null;
  for (let i = Math.max(0, startIdx); i < messages.length; i++) {
    const m = messages[i]!;
    if (m.role === "assistant" && Array.isArray(m.content)) {
      for (const b of m.content as Array<{ type: string; name?: string }>) {
        if (b.type === "tool_use" && b.name) called.push(b.name);
      }
    }
    if (m.role === "user") {
      if (isApprovalMsg(textOf(m))) approved = true;
      if (Array.isArray(m.content)) {
        for (const b of m.content as Array<{ type: string; content?: unknown }>) {
          if (b.type === "tool_result") {
            const c = b.content as string | Array<{ type: string; text?: string }>;
            try {
              lastResult = JSON.parse(typeof c === "string" ? c : c.find((x) => x.type === "text")?.text ?? "{}");
            } catch {
              lastResult = null;
            }
          }
        }
      }
    }
  }
  return { called, lastResult, approved };
};

const resultOf = (messages: BetaMessageParam[], startIdx: number, toolName: string): Record<string, unknown> | null => {
  const idToName = new Map<string, string>();
  let found: Record<string, unknown> | null = null;
  for (let i = Math.max(0, startIdx); i < messages.length; i++) {
    const m = messages[i]!;
    if (m.role === "assistant" && Array.isArray(m.content)) {
      for (const b of m.content as Array<{ type: string; id?: string; name?: string }>) {
        if (b.type === "tool_use" && b.id && b.name) idToName.set(b.id, b.name);
      }
    }
    if (m.role === "user" && Array.isArray(m.content)) {
      for (const b of m.content as Array<{ type: string; tool_use_id?: string; content?: unknown }>) {
        if (b.type === "tool_result" && b.tool_use_id && idToName.get(b.tool_use_id) === toolName) {
          const c = b.content as string | Array<{ type: string; text?: string }>;
          try {
            const parsed = JSON.parse(typeof c === "string" ? c : c.find((x) => x.type === "text")?.text ?? "{}");
            if (parsed?.ok && parsed?.data) found = parsed.data as Record<string, unknown>;
          } catch {
            /* ignore */
          }
        }
      }
    }
  }
  return found;
};

let seq = 0;
const call = (name: string, input: Record<string, unknown>) =>
  ({ type: "tool_use", id: `toolu_builtin_${Date.now()}_${++seq}`, name, input }) as unknown as BetaContentBlock;
const say = (text: string) => ({ type: "text", text, citations: null }) as unknown as BetaContentBlock;

/** Build a complete, schema-valid CompositionDoc from one of the 14 ready-made FULL Layer templates. */
export const buildBuiltinComposition = (
  parsed: ParsedUser,
  projectAssets: Array<{ path: string; kind: string; meta?: { durationSec?: number } }>,
  opts: { customLayerComponent?: string } = {},
): { doc: CompositionDoc; templateId: string; templateNameKm: string; scenes: number; chapters: number; mediaUsed: number } => {
  const combinedText = `${parsed.prompt}\n${parsed.docs.map((d) => d.text.slice(0, 600)).join("\n")}`;
  const recipeIds = classifyPrompt(combinedText).slice(0, 2).map((r) => r.id);
  const tpl = matchRecipeTemplate(combinedText, recipeIds);

  const segs = buildSegments(parsed.prompt, parsed.docs);
  const explicitSec = parseDurationSec(parsed.prompt, parsed.targetMin);
  const autoSec = segs.length > 0 ? Math.max(tpl.defaultDurationSec, Math.min(1800, segs.length * 6 + 6)) : tpl.defaultDurationSec;
  const durationSec = explicitSec ?? autoSec;
  const aspect = parseAspect(combinedText);
  const fps = parseFps(parsed.prompt);
  const palette = pickPalette(parsed.prompt);
  const title = extractTitle(parsed.prompt, parsed.docs);
  const chartData = extractNumbers(combinedText);

  const assetByPath = new Map(projectAssets.map((a) => [a.path, a]));
  const attachedPaths = parsed.mediaHints.map((h) => h.path).filter((p) => assetByPath.has(p));
  const mediaAssets = attachedPaths
    .map((p) => assetByPath.get(p)!)
    .filter((a): a is { path: string; kind: "image" | "video"; meta?: { durationSec?: number } } => a.kind === "image" || a.kind === "video")
    .map((a) => ({ path: a.path, kind: a.kind, durationSec: a.meta?.durationSec }));
  const audioInfo = attachedPaths.map((p) => assetByPath.get(p)!).find((a) => a.kind === "audio");

  const built = buildRecipeTemplate(tpl.id, {
    id: "builtin_draft",
    title,
    aspect,
    durationSec,
    fps,
    palette,
    segments: segs.length ? segs : undefined,
    chartData,
    mediaAssets,
    audioAsset: audioInfo ? { path: audioInfo.path, durationSec: audioInfo.meta?.durationSec } : null,
    customLayerComponent: opts.customLayerComponent,
  });

  return {
    doc: built.doc,
    templateId: built.template.id,
    templateNameKm: built.template.title.km,
    scenes: built.scenes,
    chapters: built.chapters,
    mediaUsed: built.mediaUsed,
  };
};

export const builtinDavinModel = (): DavinModel => ({
  async next({ messages }): Promise<ModelTurn> {
    const turn = (content: BetaContentBlock[]): ModelTurn => ({
      content,
      stop_reason: content.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn",
      usage: { input_tokens: 0, output_tokens: 0 },
      model: "davin-builtin",
    });

    const { index, parsed } = parseLatestUser(messages);
    const { called, lastResult, approved } = turnTools(messages, index);
    const hasExistingBuild = messages.some(
      (m) => m.role === "assistant" && Array.isArray(m.content) && (m.content as Array<{ type: string; name?: string }>).some((b) => b.type === "tool_use" && b.name === "composition_write"),
    );

    if (lastResult && lastResult.ok === false) {
      return turn([say(`⚠️ (Davin Built-in) ជំហានមួយមិនជោគជ័យ៖ ${lastResult.error ?? "unknown error"}\nA step failed: ${lastResult.error ?? "unknown error"}`)]);
    }

    // 1. Follow-up: draw & overlay a brand-new custom TSX layer onto the existing video
    if (detectDrawOnlyRequest(parsed, hasExistingBuild)) {
      const palette = pickPalette(parsed.prompt);
      const gen = generateCustomLayer(parsed.prompt, palette?.accent ?? "#F59E0B");
      if (!called.includes("layer_create")) {
        return turn([
          say(`🎨 (Davin Built-in · $0) កំពុងគូរ Custom Layer ថ្មី «${gen.name}» (${gen.descriptionKm})...`),
          call("layer_create", { name: gen.name, code: gen.code }),
        ]);
      }
      if (!called.includes("timeline_edit")) {
        const layerId = `custom_${gen.kind}_${Date.now().toString(36).slice(-4)}`;
        const isFrame = gen.kind === "frame";
        return turn([
          call("timeline_edit", {
            ops: [
              { op: "add_track", kind: "visual", trackId: "custom_draw" },
              {
                op: "insert",
                trackId: "custom_draw",
                layer: {
                  id: layerId,
                  name: gen.name,
                  type: "code",
                  component: gen.componentPath,
                  startSec: 0,
                  durationSec: 12,
                  box: isFrame ? { x: 24, y: 24, width: 1032, height: 1032 } : { x: 60, y: 60, width: 320, height: 180 },
                  props: { label: extractTitle(parsed.prompt, [])?.slice(0, 14) || "NEW", accent: palette?.accent ?? "#F59E0B" },
                },
              },
            ],
            summary: `Drew custom layer ${gen.name}`,
          }),
        ]);
      }
      return turn([say(`✅ (Davin Built-in · $0) បានគូរ និងបន្ថែម Layer ថ្មី \`${gen.componentPath}\` (${gen.descriptionKm}) លើ Timeline រួចរាល់! អ្នកអាចកែទីតាំង/ពណ៌ ឬចុច Undo បាន។`)]);
    }

    // 2. Small direct edit commands (no new plan needed)
    const quick = detectQuickEdit(parsed);
    if (quick) {
      if (quick.ops.length > 0 && !called.includes("timeline_edit")) {
        return turn([call("timeline_edit", { ops: quick.ops, summary: quick.summary })]);
      }
      if (quick.render && !called.includes("render_final")) {
        return turn([call("render_final", { tier: quick.render })]);
      }
      if (quick.render && !called.includes("deliver_package")) {
        return turn([call("deliver_package", {})]);
      }
      return turn([say(`✅ (Davin Built-in · $0) បានកែរួចរាល់៖ ${quick.summary}។ អ្នកអាចចុច Undo ឬបន្តបញ្ជាបាន!`)]);
    }

    // 3. Full video build flow: auto-pick one of 14 pre-drawn Layer templates + optionally draw a custom TSX layer!
    const combinedText = `${parsed.prompt}\n${parsed.docs.map((d) => d.text.slice(0, 600)).join("\n")}`;
    const recipeIds = classifyPrompt(combinedText).slice(0, 2).map((r) => r.id);
    const tpl = matchRecipeTemplate(combinedText, recipeIds);
    const wantsCustom = wantsCustomLayer(parsed.prompt);
    const palette = pickPalette(parsed.prompt) ?? tpl.palette;
    const customGen = wantsCustom ? generateCustomLayer(parsed.prompt, palette.accent) : null;

    const segs = buildSegments(parsed.prompt, parsed.docs);
    const durationSec = parseDurationSec(parsed.prompt, parsed.targetMin) ?? (segs.length ? Math.max(tpl.defaultDurationSec, Math.min(1800, segs.length * 6 + 6)) : tpl.defaultDurationSec);
    const aspect = parseAspect(combinedText) ?? (durationSec >= 300 ? "16:9" : tpl.defaultAspect);
    const platform = aspect === "16:9" ? "youtube" : aspect === "1:1" ? "facebook" : "tiktok";
    const tier = parseTier(parsed.prompt, durationSec);
    const title = extractTitle(parsed.prompt, parsed.docs) ?? tpl.title.km;
    const isLong = durationSec >= 300;
    const minLabel = isLong ? `${Math.round(durationSec / 60)} នាទី` : `${durationSec} វិនាទី`;

    if (!called.includes("plan_video")) {
      const docNote = parsed.docs.length ? ` + ${parsed.docs.length} script/doc file(s)` : "";
      const mediaNote = parsed.mediaHints.length ? ` + ${parsed.mediaHints.length} media file(s)` : "";
      const customNote = customGen ? ` + គូរ Layer ថ្មី (${customGen.name})` : "";
      const plan = {
        recipe: [tpl.id],
        summary_km: `(Davin Built-in · $0) ប្រើ Template «${tpl.title.km}» បង្កើត «${title}» (${minLabel}, ${aspect})${docNote}${mediaNote}${customNote}`,
        summary_en: `(Davin Built-in · $0) Pull template "${tpl.title.en}" (${tpl.id}) to build "${title}" (${durationSec}s, ${aspect})${docNote}${mediaNote}${customGen ? ` + draw custom ${customGen.name}` : ""}, then render ${tier}.`,
        deliverables: [{ aspect, durationSec, platform }],
        nodes: [
          { id: "assets", agent: "editor", task: `Load ready-made Layer template "${tpl.id}" and inspect attached assets`, inputs: [], checkpoint: false, estimateCredits: 0 },
          ...(customGen ? [{ id: "draw", agent: "motion_graphics", task: `Draw custom Remotion layer ${customGen.name} (${customGen.descriptionEn})`, inputs: ["assets"], checkpoint: false, estimateCredits: 0 }] : []),
          { id: "compose", agent: "motion_graphics", task: `Fill template layers (${isLong ? "chaptered " : ""}titles, cards, lower-third, progress bar, captions${customGen ? ", custom layer" : ""})`, inputs: [customGen ? "draw" : "assets"], checkpoint: false, estimateCredits: 0 },
          { id: "check", agent: "qc_reviewer", task: "Validate Layer Code Rules and Composition JSON", inputs: ["compose"], checkpoint: false, estimateCredits: 0 },
          { id: "render", agent: "publisher", task: `Render ${tier} MP4 and create delivery package`, inputs: ["check"], checkpoint: false, estimateCredits: 0 },
        ],
        totalEstimateCredits: 0,
        assumptions: [
          `Ready-made full-layer template: ${tpl.title.en} (${tpl.id}).`,
          "Built-in Local Davin AI ($0 API cost, no ANTHROPIC_API_KEY required).",
          isLong ? "Long video (5–30 min): uses reusable motion-graphics layers, uploaded media, and captions." : "All layers use Kantumruy Pro Khmer font and built-in animated components.",
        ],
      };
      return turn([say(`🗺️ (Davin Built-in · $0) ខ្ញុំបានទាញ Template «${tpl.title.km}» សម្រាប់ «${title}» (${minLabel})${customNote}។`), call("plan_video", { plan })]);
    }

    if (lastResult?.data?.status === "waiting_for_user_approval" && !approved) {
      return turn([say(`📋 ផែនការរួចរាល់ហើយ (${tpl.title.km} · ${minLabel} · 0 credits) — សូមចុច «យល់ព្រមលើផែនការ» ដើម្បីចាប់ផ្ដើម!`)]);
    }

    if (!called.includes("layer_list")) {
      return turn([call("layer_list", {})]);
    }

    if (customGen && !called.includes("layer_create")) {
      return turn([
        say(`🎨 កំពុងគូរ Custom Layer ថ្មី «${customGen.name}» (${customGen.descriptionKm})...`),
        call("layer_create", { name: customGen.name, code: customGen.code }),
      ]);
    }

    if (!called.includes("composition_write")) {
      const assetsData = resultOf(messages, index, "layer_list");
      const rawAssets = ((assetsData?.assets as Array<{ path: string; kind: string; meta?: { durationSec?: number } }>) ?? []);
      const built = buildBuiltinComposition(parsed, rawAssets, {
        customLayerComponent: customGen?.componentPath,
      });
      return turn([
        say(`🎞️ កំពុងដាក់ទិន្នន័យចូល Template «${built.templateNameKm}»៖ ${built.scenes} scenes (${built.chapters} chapter), media ${built.mediaUsed} ឯកសារ${customGen ? `, + Custom Layer ${customGen.name}` : ""}...`),
        call("composition_write", { doc: built.doc }),
      ]);
    }

    if (!called.includes("code_check")) {
      return turn([call("code_check", {})]);
    }

    if (!called.includes("render_final")) {
      return turn([call("render_final", { tier })]);
    }

    if (!called.includes("deliver_package")) {
      return turn([call("deliver_package", {})]);
    }

    return turn([
      say(
        `✅ (Davin Built-in · $0) រួចរាល់! វីដេអូ «${title}» ប្រើ Template «${tpl.title.km}» (${minLabel}, ${tier})${customGen ? ` + Custom Layer \`${customGen.name}\`` : ""} និងកញ្ចប់ប្រគល់ (MP4, SRT/VTT, cover, project.zip) រួចរាល់ហើយ!\n` +
          `អ្នកអាចបញ្ជាកែបន្ថែម ឧ. «គូរ ring ថ្មី», «ប្ដូរពណ៌ផ្ទៃខៀវ», «ប្ដូរ 60 fps», ឬ «render 1080p»!`,
      ),
    ]);
  },
});
