import type { CompositionDoc, Layer } from "./composition";
import type { EditOp } from "./edit-ops";

/**
 * QC Reviewer rules (master prompt §11). Pure checks over a composition plus facts the caller measured
 * (loudness of the mix, visual findings on stills, asset provenance, consent). Every finding has a severity,
 * a timestamp when it has one, and a fix: edit ops that can be applied automatically, a regeneration of one
 * clip, or a manual step for the user.
 */

export type Severity = "blocker" | "major" | "minor";
export type QcFix =
  | { kind: "ops"; ops: EditOp[]; summary: string }
  | { kind: "regenerate"; layerId: string; src: string; reason: string }
  | { kind: "manual"; hint: string };

export type QcFinding = {
  id: string;
  rule: string;
  severity: Severity;
  atSec?: number;
  layerId?: string;
  message_en: string;
  message_km: string;
  fix?: QcFix;
};

export type VisualFinding = { atSec: number; kind: "bad_hands" | "face_artifact" | "baked_text" | "identity_drift" | "flicker"; confidence: number; layerId?: string; note?: string };

export type QcFacts = {
  /** Target length and platform from the plan/brief. */
  targetDurationSec?: number;
  aspect?: string;
  /** Measured on the rendered mix (worker ebur128). */
  loudness?: { integratedLufs: number; truePeakDb: number };
  /** Vision findings on sampled stills (detector or a reviewer). */
  visual?: VisualFinding[];
  /** Per asset src ("asset:<path>"): provenance facts. */
  assets?: Record<string, { generated?: boolean; model?: string; licence?: string; kind?: string; entities?: string[] }>;
  /** Entities used whose consent is missing or revoked. */
  consentMissing?: { entityId: string; name: string; src?: string }[];
  /** Voice word timings on the timeline, to check caption sync. */
  voiceWords?: { startSec: number; endSec: number; text: string }[];
  /** CTA words for this brand (memory), checked in the last 25 %. */
  ctaWords?: string[];
  ctaText?: string;
};

/* ---------------- Khmer text ---------------- */

const COENG = "\u17D2";
const CONSONANT = /[\u1780-\u17A2]/;
const DEP_VOWEL = /[\u17B6-\u17C5]/;
const SIGN = /[\u17C6-\u17D1\u17D3\u17DD]/;

/**
 * Spelling-level problems a renderer turns into dotted circles or broken stacks: a subscript sign (coeng) not
 * followed by a consonant, two dependent vowels in a row, a vowel or sign with no base, stray zero-width joiners,
 * and text that is not NFC. Returns the fixed text too (safe, mechanical fixes only).
 */
export const lintKhmer = (text: string): { issues: string[]; fixed: string } => {
  const issues: string[] = [];
  if (text !== text.normalize("NFC")) issues.push("not NFC normalised");
  let fixed = text.normalize("NFC").replace(/[\u200C\u200D]/g, () => {
    issues.push("zero-width joiner");
    return "";
  });
  const chars = [...fixed];
  const out: string[] = [];
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i]!;
    const prev = out[out.length - 1];
    const next = chars[i + 1];
    if (c === COENG && !(next && CONSONANT.test(next))) {
      issues.push(`subscript sign (្) without a consonant after it at ${i}`);
      continue;
    }
    if (DEP_VOWEL.test(c) && prev && DEP_VOWEL.test(prev)) {
      issues.push(`two vowel signs in a row at ${i}`);
      if (c === prev) continue; // exact duplicate: drop it
    }
    if ((DEP_VOWEL.test(c) || SIGN.test(c)) && (!prev || /[\s\u200B]/.test(prev))) issues.push(`vowel or sign with no consonant at ${i}`);
    out.push(c);
  }
  fixed = out.join("");
  return { issues, fixed };
};

/* ---------------- geometry ---------------- */

/** Platform safe area for 9:16: keep text out of the top 10 %, bottom 20 % (UI, captions bar) and 5 % sides. */
export const safeArea = (w: number, h: number) => (h > w ? { x: w * 0.05, y: h * 0.1, width: w * 0.9, height: h * 0.7 } : { x: w * 0.05, y: h * 0.05, width: w * 0.9, height: h * 0.9 });

const layerText = (l: Layer): string[] => {
  const p = (l.props ?? {}) as Record<string, unknown>;
  const out: string[] = [];
  for (const k of ["text", "title", "subtitle", "label", "cta"]) if (typeof p[k] === "string") out.push(p[k] as string);
  if (Array.isArray(p.lines)) for (const x of p.lines as { text?: unknown }[]) if (typeof x?.text === "string") out.push(x.text);
  if (Array.isArray(p.items)) for (const x of p.items as unknown[]) if (typeof x === "string") out.push(x);
  return out;
};

const allLayers = (doc: CompositionDoc) => doc.tracks.filter((t) => !t.hidden).flatMap((t) => t.layers.filter((l) => !l.hidden).map((l) => ({ track: t, layer: l })));

const DEFAULT_CTA = ["ទិញ", "កុម្ម៉ង់", "ទាក់ទង", "ចុច", "តាមដាន", "ចូលរួម", "ឥឡូវនេះ", "buy", "order", "shop", "follow", "subscribe", "link", "download", "sign up", "call", "visit", "learn more"];

let seq = 0;
const fid = (rule: string) => `${rule}_${(++seq).toString(36)}`;

/** All rule checks. `rules` limits which run (recipe QC list); unknown ids are ignored. */
export const checkComposition = (doc: CompositionDoc, facts: QcFacts = {}, rules?: string[]): QcFinding[] => {
  const on = (r: string) => !rules || rules.includes(r);
  const F: QcFinding[] = [];
  const layers = allLayers(doc);
  const textual = layers.filter(({ layer }) => ["text", "caption", "code"].includes(layer.type) && layerText(layer).length);

  // Story: length ±5 %.
  if (on("length") && facts.targetDurationSec) {
    const t = facts.targetDurationSec;
    const diff = (doc.durationSec - t) / t;
    if (Math.abs(diff) > 0.05)
      F.push({
        id: fid("length"),
        rule: "length",
        severity: Math.abs(diff) > 0.2 ? "major" : "minor",
        message_en: `Length ${doc.durationSec.toFixed(1)} s is ${diff > 0 ? "over" : "under"} the ${t} s target by ${Math.abs(diff * 100).toFixed(0)} % (allowed ±5 %).`,
        message_km: `ប្រវែង ${doc.durationSec.toFixed(1)} វិនាទី ${diff > 0 ? "លើស" : "ខ្វះ"}គោលដៅ ${t} វិនាទី ${Math.abs(diff * 100).toFixed(0)}% (អនុញ្ញាត ±5%)។`,
        fix: diff > 0 && doc.durationSec - t < 3 ? { kind: "ops", ops: [{ op: "set_duration", durationSec: t }], summary: `Trim the end to ${t} s` } : { kind: "manual", hint: diff > 0 ? "Cut weaker shots or tighten pauses." : "Add a shot or hold the CTA longer." },
      });
  }

  // Story: a hook in the first 3 s (on-screen text or speech starting by 3 s).
  if (on("hook_3s")) {
    const textEarly = textual.some(({ layer }) => layer.startSec <= 3 && layer.type !== "caption");
    const voice = doc.audio.filter((a) => a.kind === "voice" && !a.muted).flatMap((a) => a.clips);
    const speechEarly = voice.some((c) => c.startSec <= 1.5) || (facts.voiceWords ?? []).some((w) => w.startSec <= 1.5);
    if (!textEarly && !speechEarly) {
      const first = [...textual].sort((a, b) => a.layer.startSec - b.layer.startSec)[0];
      F.push({
        id: fid("hook"),
        rule: "hook_3s",
        severity: "major",
        atSec: 0,
        message_en: "No hook in the first 3 seconds: no on-screen text and no speech before 1.5 s.",
        message_km: "គ្មានការទាក់ទាញក្នុង ៣ វិនាទីដំបូង៖ គ្មានអក្សរលើអេក្រង់ ហើយគ្មានសំឡេងនិយាយមុន ១.៥ វិនាទី។",
        fix: first && first.layer.type !== "caption" ? { kind: "ops", ops: [{ op: "update", id: first.layer.id, patch: { startSec: 0.2 } }], summary: `Move "${layerText(first.layer)[0]!.slice(0, 24)}" to 0.2 s` } : { kind: "manual", hint: "Open with a bold question or result in the first 3 s (scriptwriter)." },
      });
    }
  }

  // Story: a CTA in the last 25 %.
  if (on("cta")) {
    const words = [...DEFAULT_CTA, ...(facts.ctaWords ?? [])].map((w) => w.toLowerCase());
    const late = textual.filter(({ layer }) => layer.startSec + layer.durationSec >= doc.durationSec * 0.75);
    const hasCta = late.some(({ layer }) => layerText(layer).some((t) => words.some((w) => t.toLowerCase().includes(w))));
    if (!hasCta) {
      const at = Math.max(0, doc.durationSec - 3);
      const text = facts.ctaText ?? "ចុចតំណភ្ជាប់ ដើម្បីកុម្ម៉ង់ឥឡូវនេះ";
      const box = doc.height > doc.width ? { x: doc.width * 0.08, y: doc.height * 0.58, width: doc.width * 0.84, height: doc.height * 0.1 } : { x: doc.width * 0.1, y: doc.height * 0.7, width: doc.width * 0.8, height: doc.height * 0.12 };
      F.push({
        id: fid("cta"),
        rule: "cta",
        severity: "major",
        atSec: at,
        message_en: "No call to action in the last quarter of the video.",
        message_km: "គ្មានការអំពាវនាវឱ្យធ្វើសកម្មភាព (CTA) នៅចុងវីដេអូ។",
        fix: {
          kind: "ops",
          summary: `Add CTA "${text}" for the last 3 s`,
          ops: [
            { op: "add_track", kind: "visual", trackId: "qc_cta", name: "CTA" },
            { op: "insert", trackId: "qc_cta", layer: { id: "qc_cta_text", name: "CTA", type: "text", startSec: at, durationSec: doc.durationSec - at, box, enter: { type: "pop", durationSec: 0.4 }, props: { text, fontSize: Math.round(doc.width / 16), color: "#FFFFFF", background: "#E4572E", align: "center", weight: 800 } } as never },
          ],
        },
      });
    }
  }

  // Khmer text: spelling-level problems.
  if (on("khmer_text"))
    for (const { layer } of textual) {
      const p = (layer.props ?? {}) as Record<string, unknown>;
      const patch: Record<string, unknown> = {};
      const issues: string[] = [];
      for (const k of ["text", "title", "subtitle", "label", "cta"]) {
        if (typeof p[k] !== "string") continue;
        const r = lintKhmer(p[k] as string);
        if (r.issues.length) {
          issues.push(...r.issues);
          patch[k] = r.fixed;
        }
      }
      if (Array.isArray(p.lines)) {
        let changed = false;
        const lines = (p.lines as { text: string }[]).map((x) => {
          const r = lintKhmer(x.text ?? "");
          if (r.issues.length) {
            issues.push(...r.issues);
            changed = true;
          }
          return { ...x, text: r.fixed };
        });
        if (changed) patch.lines = lines;
      }
      if (issues.length)
        F.push({
          id: fid("khmer"),
          rule: "khmer_text",
          severity: issues.some((i) => i.startsWith("subscript") || i.startsWith("vowel")) ? "major" : "minor",
          atSec: layer.startSec,
          layerId: layer.id,
          message_en: `Khmer text in "${layer.name || layer.id}": ${[...new Set(issues.map((i) => i.replace(/ at \d+$/, "")))].join(", ")}.`,
          message_km: `អក្សរខ្មែរក្នុង "${layer.name || layer.id}" មានបញ្ហា (ជើងអក្សរ/ស្រៈ)។`,
          fix: { kind: "ops", ops: [{ op: "update", id: layer.id, patch: { props: { ...p, ...patch } } }], summary: `Fix Khmer text in ${layer.name || layer.id}` },
        });
    }

  // Khmer text: safe margins (text inside the platform safe area).
  if (on("safe_margins")) {
    const sa = safeArea(doc.width, doc.height);
    for (const { layer } of textual) {
      const b = layer.box;
      if (!b || layer.type === "caption") continue;
      const outside = b.x < sa.x - 1 || b.y < sa.y - 1 || b.x + b.width > sa.x + sa.width + 1 || b.y + b.height > sa.y + sa.height + 1;
      if (!outside) continue;
      const width = Math.min(b.width, sa.width);
      const height = Math.min(b.height, sa.height);
      const box = { x: Math.round(Math.min(Math.max(b.x, sa.x), sa.x + sa.width - width)), y: Math.round(Math.min(Math.max(b.y, sa.y), sa.y + sa.height - height)), width: Math.round(width), height: Math.round(height) };
      F.push({
        id: fid("safe"),
        rule: "safe_margins",
        severity: doc.height > doc.width ? "major" : "minor",
        atSec: layer.startSec,
        layerId: layer.id,
        message_en: `"${layer.name || layer.id}" is outside the ${doc.height > doc.width ? "9:16" : "frame"} safe area (platform buttons may cover it).`,
        message_km: `"${layer.name || layer.id}" នៅក្រៅតំបន់សុវត្ថិភាព (ប៊ូតុងរបស់ TikTok/Reels អាចបាំង)។`,
        fix: { kind: "ops", ops: [{ op: "update", id: layer.id, patch: { box } }], summary: `Move ${layer.name || layer.id} into the safe area` },
      });
    }
  }

  // Audio: loudness −16…−14 LUFS, true peak ≤ −1 dBTP.
  if (on("loudness") && facts.loudness) {
    const { integratedLufs: I, truePeakDb: tp } = facts.loudness;
    if (I < -16.5 || I > -13.5 || tp > -1)
      F.push({
        id: fid("loud"),
        rule: "loudness",
        severity: tp > 0 ? "major" : "minor",
        message_en: `Mix is ${I.toFixed(1)} LUFS, peak ${tp.toFixed(1)} dBTP (target −16 to −14 LUFS, peak ≤ −1).`,
        message_km: `កម្រិតសំឡេង ${I.toFixed(1)} LUFS (គោលដៅ −16 ដល់ −14 LUFS)${tp > -1 ? " និងមានការកាត់សំឡេង" : ""}។`,
        fix: { kind: "ops", ops: [{ op: "normalize_loudness", targetLufs: -14 }], summary: "Normalise to −14 LUFS" },
      });
  }

  // Audio: music ducked about −12 dB under voice.
  if (on("loudness") || on("ducking")) {
    const voice = doc.audio.find((a) => a.kind === "voice" && !a.muted && a.clips.length);
    for (const m of doc.audio.filter((a) => a.kind === "music" && !a.muted && a.clips.length)) {
      if (!voice) break;
      const ducked = m.duckUnder && (m.duckDb ?? -12) <= -9;
      const quiet = (m.gainDb ?? 0) <= -14;
      if (!ducked && !quiet)
        F.push({
          id: fid("duck"),
          rule: "loudness",
          severity: "minor",
          message_en: `Music "${m.name ?? m.id}" is not ducked under the voice.`,
          message_km: `តន្ត្រី "${m.name ?? m.id}" មិនបានបន្ថយពេលមានសំឡេងនិយាយ។`,
          fix: { kind: "ops", ops: [{ op: "duck_music", trackId: m.id, underTrackId: voice.id, db: -12 }], summary: "Duck music −12 dB under voice" },
        });
    }
  }

  // Captions: within ±120 ms of the spoken words.
  if (on("caption_sync") && facts.voiceWords?.length) {
    const words = facts.voiceWords;
    for (const { layer } of layers.filter(({ layer }) => layer.type === "caption")) {
      const lines = (((layer.props ?? {}) as { lines?: { startSec: number; endSec: number; text: string }[] }).lines ?? []).map((l) => ({ ...l, startSec: l.startSec + layer.startSec }));
      let worst = 0;
      let at = 0;
      for (const l of lines) {
        const near = words.reduce((best, w) => (Math.abs(w.startSec - l.startSec) < Math.abs(best - l.startSec) ? w.startSec : best), Infinity);
        const off = Math.abs(near - l.startSec);
        if (Number.isFinite(off) && off > worst) {
          worst = off;
          at = l.startSec;
        }
      }
      if (worst > 0.12)
        F.push({
          id: fid("caps"),
          rule: "caption_sync",
          severity: worst > 0.4 ? "major" : "minor",
          atSec: at,
          layerId: layer.id,
          message_en: `Captions drift up to ${(worst * 1000).toFixed(0)} ms from the speech (allowed ±120 ms).`,
          message_km: `អក្សររត់មិនស៊ីសំឡេង រហូតដល់ ${(worst * 1000).toFixed(0)} មិល្លីវិនាទី។`,
          fix: { kind: "manual", hint: "Rebuild captions from the voice word timings (captions_from_voice)." },
        });
    }
  }

  // Rights: consent for real people.
  if (on("consent"))
    for (const c of facts.consentMissing ?? [])
      F.push({
        id: fid("consent"),
        rule: "consent",
        severity: "blocker",
        message_en: `No valid consent for "${c.name}" (a real person's face or voice). It cannot be published.`,
        message_km: `គ្មានការយល់ព្រមត្រឹមត្រូវពី "${c.name}" សម្រាប់មុខ ឬសំឡេង។ មិនអាចផ្សព្វផ្សាយបានទេ។`,
        fix: { kind: "manual", hint: "Record consent in Library → the person, or replace the clip with a fictional character." },
      });

  // Rights: licensed music, AI disclosure.
  if (on("music_licence") || on("rights") || on("consent")) {
    for (const a of doc.audio.filter((x) => x.kind === "music" && !x.muted))
      for (const c of a.clips) {
        const meta = facts.assets?.[c.src];
        if (meta && !meta.generated && !meta.licence)
          F.push({
            id: fid("lic"),
            rule: "music_licence",
            severity: "major",
            atSec: c.startSec,
            message_en: `Music "${c.src}" has no licence recorded.`,
            message_km: `តន្ត្រី "${c.src}" មិនមានអាជ្ញាប័ណ្ណ។`,
            fix: { kind: "manual", hint: "Add the licence in the asset details, or replace it with generated music (generate_audio)." },
          });
      }
    const generated = Object.values(facts.assets ?? {}).filter((a) => a.generated);
    if (generated.length)
      F.push({
        id: fid("ai"),
        rule: "rights",
        severity: "minor",
        message_en: `${generated.length} AI-generated asset(s): the upload must be labelled as AI-generated content.`,
        message_km: `មាន ${generated.length} ធាតុបង្កើតដោយ AI៖ ត្រូវដាក់ស្លាក “មាតិកាបង្កើតដោយ AI” ពេលផ្សព្វផ្សាយ។`,
        fix: { kind: "manual", hint: "The Publisher sets the AI-content label on every platform." },
      });
  }

  // Visual: findings from the detector / reviewer on stills.
  for (const v of facts.visual ?? []) {
    const rule = v.kind === "bad_hands" || v.kind === "face_artifact" ? "faces_hands" : v.kind === "baked_text" ? "baked_text" : v.kind === "identity_drift" ? "identity" : "flicker";
    if (!on(rule)) continue;
    const hit = v.layerId ? layers.find(({ layer }) => layer.id === v.layerId) : layers.find(({ layer }) => (layer.type === "video" || layer.type === "image") && v.atSec >= layer.startSec && v.atSec < layer.startSec + layer.durationSec);
    const label = { bad_hands: "malformed hands", face_artifact: "a distorted face", baked_text: "garbled text baked into the picture", identity_drift: "the character's face changed", flicker: "flicker" }[v.kind];
    const label_km = { bad_hands: "ដៃខុសទម្រង់", face_artifact: "មុខខូចទ្រង់ទ្រាយ", baked_text: "អក្សរខូចក្នុងរូបភាព", identity_drift: "មុខតួអង្គប្រែប្រួល", flicker: "រូបភាពភ្លឹបភ្លែត" }[v.kind];
    F.push({
      id: fid("vis"),
      rule,
      severity: v.confidence >= 0.8 && v.kind !== "flicker" ? "major" : "minor",
      atSec: v.atSec,
      layerId: hit?.layer.id,
      message_en: `At ${v.atSec.toFixed(1)} s: ${label}${v.note ? ` (${v.note})` : ""}.`,
      message_km: `នៅ ${v.atSec.toFixed(1)} វិនាទី៖ ${label_km}។`,
      fix: hit?.layer.src ? { kind: "regenerate", layerId: hit.layer.id, src: hit.layer.src, reason: label } : { kind: "manual", hint: "Replace or trim this moment." },
    });
  }

  const order: Record<Severity, number> = { blocker: 0, major: 1, minor: 2 };
  return F.sort((a, b) => order[a.severity] - order[b.severity] || (a.atSec ?? 0) - (b.atSec ?? 0));
};

/** Passed = no blocker and no major. */
export const qcPassed = (f: QcFinding[]) => !f.some((x) => x.severity === "blocker" || x.severity === "major");
