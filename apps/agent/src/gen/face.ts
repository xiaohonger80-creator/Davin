import { readFile } from "node:fs/promises";

/**
 * Face similarity for consistency QC, through a free CPU Hugging Face Space (no GPU quota, nothing installed).
 * `KVAOS_FACE_SPACE` picks another Space with the same two-image API. Images are sent to that Space, so only
 * generated characters and people with a consent record are compared.
 */
export type FaceResult = { score: number | null; same: boolean | null; detail: string; space: string };

export const FACE_THRESHOLD = Number(process.env.KVAOS_FACE_THRESHOLD ?? 0.5);

/** Pulls a 0–1 similarity out of the Space's text outputs ("Similarity: 83.2%", "0.71", "distance 0.4"…). */
export const parseFaceOutput = (texts: string[]): { score: number | null; same: boolean | null } => {
  const all = texts.join(" | ");
  if (/no face|not detect|could not find/i.test(all)) return { score: null, same: null };
  let score: number | null = null;
  const pct = all.match(/(-?\d+(?:\.\d+)?)\s*%/);
  if (pct) score = Number(pct[1]) / 100;
  else {
    const dist = all.match(/distance[^0-9-]*(-?\d+(?:\.\d+)?)/i);
    const sim = all.match(/(?:similarity|score|cosine)[^0-9-]*(-?\d+(?:\.\d+)?)/i) ?? all.match(/(-?\d+\.\d+)/);
    if (sim) score = Number(sim[1]);
    else if (dist) score = Math.max(0, 1 - Number(dist[1]));
    if (score !== null && score > 1) score = score / 100;
  }
  const verdict = /\b(not the same|different|no match|not match)/i.test(all) ? false : /\b(same person|match|verified)\b/i.test(all) ? true : null;
  return { score: score === null || !Number.isFinite(score) ? null : Math.max(0, Math.min(1, score)), same: verdict };
};

export const faceSimilarity = async (a: string, b: string): Promise<FaceResult> => {
  const space = process.env.KVAOS_FACE_SPACE || "Sk1306/Face-Similarity";
  try {
    const { Client, handle_file } = await import("@gradio/client");
    const token = process.env.HF_TOKEN as `hf_${string}` | undefined;
    const client = await Client.connect(space, token ? { token } : {});
    const blob = async (p: string) => new Blob([new Uint8Array(await readFile(p))], { type: p.endsWith(".png") ? "image/png" : p.endsWith(".webp") ? "image/webp" : "image/jpeg" });
    const r = await client.predict("/predict", { image1: handle_file(await blob(a)), image2: handle_file(await blob(b)) });
    const texts = (Array.isArray(r.data) ? r.data : [r.data]).map((x) => (typeof x === "string" ? x : JSON.stringify(x)));
    const { score, same } = parseFaceOutput(texts);
    return { score, same: same ?? (score === null ? null : score >= FACE_THRESHOLD), detail: texts.join(" | ").slice(0, 300), space };
  } catch (e) {
    const msg = String((e as Error)?.message ?? e).slice(0, 200);
    return { score: null, same: null, detail: /error occurred/i.test(msg) ? "No face found in one of the images (or the Space failed)" : msg, space };
  }
};
