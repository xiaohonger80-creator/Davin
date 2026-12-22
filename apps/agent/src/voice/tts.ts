/**
 * Text-to-speech with a fallback chain (default order; see DEFAULT_TTS_ORDER / KVAOS_TTS_ORDER):
 *   1. VoxCPM2 online (free, no key, Hugging Face Space; natural, slow on the free CPU)
 *   2. KiriTTS (Khmer-first; needs KIRITTS_API_KEY)   POST https://api.kiritts.com/v1/audio/speech
 *   3. Microsoft Edge TTS (free, no key)               km-KH-SreymomNeural (female) / km-KH-PisethNeural (male)
 *
 * Edge TTS uses Edge's read-aloud service through the `msedge-tts` package. It is not an official API with a key,
 * so it may stop working without notice; that is why it is the second option, not the first.
 */
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";

export type TtsProviderId = "kiritts" | "voxcpm" | "edge";
export type Gender = "female" | "male";
export type TtsWord = { text: string; startSec: number; endSec: number };
export type TtsResult = { provider: TtsProviderId; voice: string; audio: Buffer; ext: "wav" | "mp3"; words?: TtsWord[] };
export type TtsRequest = { text: string; voice?: string; gender?: Gender };

export type TtsProvider = {
  id: TtsProviderId;
  available: () => boolean;
  synth: (req: TtsRequest) => Promise<TtsResult>;
};

/* ---------------- KiriTTS ---------------- */

const KIRI_DEFAULT: Record<Gender, string> = { female: "Maly", male: "Dara" };

export const kiriProvider = (opts: { fetchImpl?: typeof fetch; apiKey?: () => string | undefined } = {}): TtsProvider => {
  const key = opts.apiKey ?? (() => process.env.KIRITTS_API_KEY);
  return {
    id: "kiritts",
    available: () => Boolean(key()),
    synth: async ({ text, voice, gender = "female" }) => {
      const v = voice && !voice.includes("-") ? voice : KIRI_DEFAULT[gender];
      const r = await (opts.fetchImpl ?? fetch)("https://api.kiritts.com/v1/audio/speech", {
        method: "POST",
        headers: { Authorization: `Bearer ${key()}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model: "kiritts", input: text, voice: v, response_format: "wav" }),
      });
      if (!r.ok) {
        const detail = await r.text().catch(() => "");
        // Never echo the key; the API's error bodies do not contain it.
        throw new Error(`KiriTTS HTTP ${r.status}: ${detail.slice(0, 200)}`);
      }
      return { provider: "kiritts", voice: v, audio: Buffer.from(await r.arrayBuffer()), ext: "wav" };
    },
  };
};

/* ---------------- Microsoft Edge TTS ---------------- */

const EDGE_DEFAULT: Record<Gender, string> = { female: "km-KH-SreymomNeural", male: "km-KH-PisethNeural" };
const EDGE_ALIASES: Record<string, string> = { sreymom: "km-KH-SreymomNeural", piseth: "km-KH-PisethNeural" };

/** Edge word-boundary offsets are in 100-ns ticks. */
const TICKS = 10_000_000;

export const parseEdgeMetadata = (chunks: string[]): TtsWord[] => {
  const words: TtsWord[] = [];
  for (const c of chunks) {
    let j: { Metadata?: Array<{ Type?: string; Data?: { Offset?: number; Duration?: number; text?: { Text?: string } } }> };
    try {
      j = JSON.parse(c);
    } catch {
      continue;
    }
    for (const m of j.Metadata ?? []) {
      if (m.Type !== "WordBoundary" || !m.Data) continue;
      const start = (m.Data.Offset ?? 0) / TICKS;
      words.push({ text: m.Data.text?.Text ?? "", startSec: start, endSec: start + (m.Data.Duration ?? 0) / TICKS });
    }
  }
  return words;
};

type EdgeSynth = (voice: string, text: string) => Promise<{ audio: Buffer; metadata: string[] }>;

/** The read-aloud socket sometimes closes early; a fresh connection usually works. */
const realEdgeSynth: EdgeSynth = async (voice, text) => {
  let last: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      return await edgeOnce(voice, text);
    } catch (e) {
      last = e;
      await new Promise((ok) => setTimeout(ok, 600 * attempt));
    }
  }
  throw last instanceof Error ? new Error(`${last.message} (after 3 tries)`) : new Error("Edge TTS failed after 3 tries");
};

const edgeOnce: EdgeSynth = async (voice, text) => {
  const tts = new MsEdgeTTS({ connectionTimeoutMs: 15_000, synthesisTimeoutMs: 60_000 });
  try {
    await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3, { wordBoundaryEnabled: true });
    const { audioStream, metadataStream } = tts.toStream(text);
    const audio: Buffer[] = [];
    const metadata: string[] = [];
    metadataStream?.on("data", (b: Buffer) => metadata.push(b.toString("utf8")));
    await new Promise<void>((ok, fail) => {
      audioStream.on("data", (b: Buffer) => audio.push(b));
      audioStream.on("end", () => ok());
      audioStream.on("close", () => ok());
      audioStream.on("error", fail);
    });
    const buf = Buffer.concat(audio);
    if (buf.length < 1000) throw new Error("Edge TTS returned no audio");
    return { audio: buf, metadata };
  } finally {
    tts.close();
  }
};

export const edgeProvider = (opts: { synth?: EdgeSynth } = {}): TtsProvider => ({
  id: "edge",
  available: () => process.env.KVAOS_DISABLE_EDGE_TTS !== "1",
  synth: async ({ text, voice, gender = "female" }) => {
    const v = voice ? EDGE_ALIASES[voice.toLowerCase()] ?? (voice.includes("-") ? voice : EDGE_DEFAULT[gender]) : EDGE_DEFAULT[gender];
    const { audio, metadata } = await (opts.synth ?? realEdgeSynth)(v, text);
    return { provider: "edge", voice: v, audio, ext: "mp3", words: parseEdgeMetadata(metadata) };
  },
});

/* ---------------- VoxCPM2 (online, Hugging Face Space) ---------------- */

/**
 * VoxCPM2 (OpenBMB, Apache-2.0) supports Khmer. Called online through a public Gradio Space: nothing is installed
 * locally. Default Space: the official `openbmb/VoxCPM-Demo` (free shared CPU: about 3 minutes per short clip).
 * `KVAOS_VOXCPM_SPACE` picks another Space with the same `/generate` API; `HF_TOKEN` (the user's own) is sent if set.
 * `voice` is a free-text voice description (VoxCPM "control instruction"), e.g. "calm female teacher".
 */
const VOX_DEFAULT_STYLE: Record<Gender, string> = { female: "A warm, clear young female voice, calm and friendly", male: "A clear, calm adult male narrator voice" };

type VoxSynth = (text: string, style: string) => Promise<Buffer>;

const realVoxSynth: VoxSynth = async (text, style) => {
  const { Client } = await import("@gradio/client");
  const space = process.env.KVAOS_VOXCPM_SPACE || "openbmb/VoxCPM-Demo";
  const token = process.env.HF_TOKEN as `hf_${string}` | undefined;
  const c = await Client.connect(space, token ? { token } : {});
  const r = await c.predict("/generate", {
    text_input: text,
    control_instruction: style,
    reference_wav_path_input: null,
    use_prompt_text: false,
    prompt_text_input: "",
    cfg_value_input: 2,
    do_normalize: false,
    denoise: false,
  });
  const f = (r.data as Array<{ url?: string } | null>)[0];
  if (!f?.url) throw new Error("VoxCPM returned no audio");
  const res = await fetch(f.url);
  if (!res.ok) throw new Error(`VoxCPM audio download HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 1000) throw new Error("VoxCPM returned empty audio");
  return buf;
};

const withTimeout = <T,>(p: Promise<T>, ms: number, what: string) =>
  Promise.race([p, new Promise<never>((_, fail) => setTimeout(() => fail(new Error(`${what} took longer than ${Math.round(ms / 1000)} s`)), ms).unref?.())]);

export const voxcpmProvider = (opts: { synth?: VoxSynth; timeoutMs?: number; retryMs?: number } = {}): TtsProvider => ({
  id: "voxcpm",
  available: () => process.env.KVAOS_DISABLE_VOXCPM !== "1",
  synth: async ({ text, voice, gender = "female" }) => {
    const style = voice && voice.length > 12 ? voice : VOX_DEFAULT_STYLE[gender];
    const timeout = opts.timeoutMs ?? Number(process.env.KVAOS_VOXCPM_TIMEOUT_SEC || 420) * 1000;
    // The free shared Space often answers "busy": wait and try again until the time limit.
    const synth = opts.synth ?? realVoxSynth;
    const deadline = Date.now() + timeout;
    const retryMs = opts.retryMs ?? 20_000;
    const attempt = async (): Promise<Buffer> => {
      for (let n = 1; ; n++) {
        try {
          return await synth(text, style);
        } catch (e) {
          const busy = /busy|queue is full|too many requests|429/i.test((e as Error).message);
          if (!busy || Date.now() + retryMs > deadline) throw e;
          await new Promise((ok) => setTimeout(ok, retryMs * Math.min(n, 3)));
        }
      }
    };
    const audio = await withTimeout(attempt(), timeout, "VoxCPM");
    return { provider: "voxcpm", voice: `VoxCPM2 · ${style}`, audio, ext: "mp3" };
  },
});

/* ---------------- Fallback chain ---------------- */

/** The user's chosen default (2026-12-22): VoxCPM2 first. `KVAOS_TTS_ORDER=kiritts,voxcpm,edge` changes it. */
export const DEFAULT_TTS_ORDER: TtsProviderId[] = ["voxcpm", "kiritts", "edge"];

export const defaultProviders = (order = process.env.KVAOS_TTS_ORDER): TtsProvider[] => {
  const make: Record<TtsProviderId, () => TtsProvider> = { kiritts: () => kiriProvider(), voxcpm: () => voxcpmProvider(), edge: () => edgeProvider() };
  const ids = (order ?? "").split(",").map((s) => s.trim()).filter((s): s is TtsProviderId => s in make);
  const list = ids.length ? [...new Set(ids)] : DEFAULT_TTS_ORDER;
  return list.map((id) => make[id]());
};

export type SynthOutcome = TtsResult & { tried: Array<{ provider: TtsProviderId; error: string }> };

/**
 * Tries the providers in order (default VoxCPM2 → KiriTTS → Edge). `prefer` moves one provider to the front.
 * Fails only when every available provider failed; the errors of each attempt are returned for the user.
 */
export const synthesize = async (req: TtsRequest & { prefer?: TtsProviderId }, providers: TtsProvider[] = defaultProviders()): Promise<SynthOutcome> => {
  const order = req.prefer ? [...providers.filter((p) => p.id === req.prefer), ...providers.filter((p) => p.id !== req.prefer)] : providers;
  const tried: SynthOutcome["tried"] = [];
  for (const p of order) {
    if (!p.available()) {
      tried.push({ provider: p.id, error: p.id === "kiritts" ? "no KIRITTS_API_KEY" : "disabled" });
      continue;
    }
    try {
      return { ...(await p.synth(req)), tried };
    } catch (e) {
      tried.push({ provider: p.id, error: (e as Error).message });
    }
  }
  throw new Error(`No voice provider worked: ${tried.map((t) => `${t.provider}: ${t.error}`).join("; ")}`);
};
