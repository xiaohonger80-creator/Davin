import { annotate, estimateWords, toTimeline, type CompositionDoc, type Range, type SrcWord } from "@kvaos/shared";
import { guardProject } from "@/lib/server/guard";
import { and, db, eq, tables } from "@/lib/server/db";
import { silences, type AssetMeta } from "@/lib/server/media";
import { latestComposition } from "@/lib/server/projects";

/**
 * Word-timed transcript of the current composition, in timeline time, plus the timeline silences (times when no
 * voice clip and no video's own sound is speaking; music is ignored). Words come from, in order:
 * an ASR transcript stored on the asset, TTS word boundaries, or an estimate from the TTS text + speech segments.
 */
type Item = { id: string; src: string; startSec: number; durationSec: number; trimStartSec?: number; playbackRate?: number };

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await guardProject(id);
  if (g.error) return g.error;
  const minSec = Math.min(5, Math.max(0.2, Number(new URL(req.url).searchParams.get("minSec") ?? 0.7)));
  const c = await latestComposition(id);
  if (!c) return Response.json({ error: "No composition" }, { status: 404 });
  const doc = c.doc as CompositionDoc;

  const rows = await (await db()).select().from(tables.assets).where(and(eq(tables.assets.projectId, id)));
  const byRef = new Map(rows.map((r) => [`asset:${r.path}`, r]));
  // Clips saved without a length play to the end of their file.
  const lenOf = (src: string, trim = 0, rate = 1) => {
    const d = Number((byRef.get(src)?.meta as AssetMeta | undefined)?.durationSec);
    return d ? (d - trim) / rate : undefined;
  };
  const items: Item[] = [
    ...doc.tracks.flatMap((t) => (t.hidden ? [] : t.layers.filter((l) => l.type === "video" && l.src && !l.hidden && (l.volume ?? 1) > 0)) as Item[]),
    ...doc.audio
      .filter((a) => (a.kind === "voice" || a.kind === "original") && !a.muted)
      .flatMap((a) =>
        a.clips
          .filter((cl) => cl.src && cl.id)
          .map((cl) => ({ ...cl, durationSec: Math.min(cl.durationSec ?? lenOf(cl.src, cl.trimStartSec, cl.playbackRate) ?? 0, doc.durationSec - cl.startSec) }) as Item)
          .filter((cl) => cl.durationSec > 0),
      ),
  ];

  const words: Array<SrcWord & { itemId: string }> = [];
  const speech: Range[] = [];
  const sources: Array<{ itemId: string; source: "asr" | "tts" | "estimate" | "none" }> = [];
  for (const it of items) {
    const a = byRef.get(it.src);
    if (!a) continue;
    const meta = a.meta as AssetMeta & { tts?: { text?: string; words?: SrcWord[] }; transcript?: { words?: SrcWord[] } };
    const sil = await silences(id, a, 0.25).catch(() => [] as Range[]);
    // speech segments of this item, in timeline time
    const rate = it.playbackRate ?? 1;
    const trim = it.trimStartSec ?? 0;
    const toT = (s: number) => it.startSec + (s - trim) / rate;
    let t = trim;
    for (const s of [...sil, { startSec: Infinity, endSec: Infinity }]) {
      const a0 = Math.max(it.startSec, toT(t));
      const b0 = Math.min(it.startSec + it.durationSec, toT(Math.min(s.startSec, Number(meta.durationSec ?? Infinity))));
      if (b0 > a0) speech.push({ startSec: a0, endSec: b0 });
      t = s.endSec;
      if (!Number.isFinite(t)) break;
    }
    let src: SrcWord[] = [];
    let kind: "asr" | "tts" | "estimate" | "none" = "none";
    if (meta.transcript?.words?.length) [src, kind] = [meta.transcript.words, "asr"];
    else if (meta.tts?.words?.length) [src, kind] = [meta.tts.words, "tts"];
    else if (meta.tts?.text && meta.durationSec) [src, kind] = [estimateWords(meta.tts.text, meta.durationSec, sil), "estimate"];
    sources.push({ itemId: it.id, source: kind });
    words.push(...toTimeline(src, it));
  }

  // Timeline silences: gaps between merged speech, inside the video.
  speech.sort((x, y) => x.startSec - y.startSec);
  const gaps: Range[] = [];
  let end = 0;
  for (const s of speech) {
    if (s.startSec - end >= minSec) gaps.push({ startSec: end, endSec: s.startSec });
    end = Math.max(end, s.endSec);
  }
  if (speech.length && doc.durationSec - end >= minSec) gaps.push({ startSec: end, endSec: doc.durationSec });
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  return Response.json({
    version: c.version,
    words: annotate(words).map((w) => ({ ...w, startSec: r3(w.startSec), endSec: r3(w.endSec) })),
    silences: speech.length ? gaps.map((s) => ({ startSec: r3(s.startSec), endSec: r3(s.endSec) })) : [],
    sources,
  });
}
