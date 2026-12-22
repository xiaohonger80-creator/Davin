/**
 * Long-video (5–30 min) prompt detection, cost/token estimation, and shared upload allowlist.
 * Estimates are intentionally rough ranges shown as warnings before a user commits to a long run.
 */

export const LONG_VIDEO_THRESHOLD_MIN = 5;
export const MAX_VIDEO_DURATION_MIN = 30;
export const DAVIN_MAX_PROMPT_CHARS = 60_000;
export const DOC_PROMPT_MAX_CHARS = 25_000;
export const DOC_PROMPT_TOTAL_CHARS = 60_000;
export const MAX_CHAT_ATTACHMENTS = 20;

export const VIDEO_EXTENSIONS = [".mp4", ".mov", ".webm"] as const;
export const IMAGE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".webp"] as const;
export const AUDIO_EXTENSIONS = [".mp3", ".wav", ".m4a"] as const;
export const DOCUMENT_EXTENSIONS = [".txt", ".md", ".markdown", ".pdf", ".srt", ".vtt", ".csv", ".json"] as const;
export const ALL_UPLOAD_EXTENSIONS = [...VIDEO_EXTENSIONS, ...IMAGE_EXTENSIONS, ...AUDIO_EXTENSIONS, ...DOCUMENT_EXTENSIONS] as const;
export const UPLOAD_ACCEPT_ATTR = ALL_UPLOAD_EXTENSIONS.join(",");

const KHMER_DIGITS = "០១២៣៤៥៦៧៨៩";
/** Convert Khmer digits (០-៩) to ASCII digits (0-9) for reliable numeric parsing. */
export const normalizeDigits = (text: string): string =>
  text.replace(/[០-៩]/g, (ch) => String(KHMER_DIGITS.indexOf(ch)));

/**
 * Detect requested video length in minutes from a Khmer or English prompt.
 * For ranges (e.g. "5-10 min" or "៥ ដល់ ១៥ នាទី"), returns the upper bound so cost warnings never underestimate.
 */
export const detectDurationMinutes = (raw: string): number | null => {
  if (!raw) return null;
  const s = normalizeDigits(raw).toLowerCase();
  const candidates: number[] = [];

  // Khmer/English half-hour phrases
  if (/កន្លះម៉ោង|half\s+(?:an?\s+)?hour/.test(s)) candidates.push(30);

  // Ranges like "5-10 min", "5 to 10 minutes", "5 ដល់ 10 នាទី"
  for (const m of s.matchAll(/(\d{1,3})\s*(?:-|–|—|to|ដល់)\s*(\d{1,3})\s*(?:minutes?|mins?|m\b|នាទី)/g)) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const hi = Math.max(a, b);
    if (hi > 0 && hi <= 180) candidates.push(hi);
  }

  // Single values like "15 minutes", "10 min", "20m", "១៥ នាទី"
  for (const m of s.matchAll(/(?:^|[\s(«"'])(\d{1,3})\s*(?:minutes?|mins?|m\b|នាទី)/g)) {
    const v = Number(m[1]);
    if (v > 0 && v <= 180) candidates.push(v);
  }

  // Hours like "1 hour" or "1 ម៉ោង" (so >30 min triggers the cap warning properly)
  for (const m of s.matchAll(/(\d{1,2}(?:\.\d+)?)\s*(?:hours?|hrs?|ម៉ោង)/g)) {
    const v = Math.round(Number(m[1]) * 60);
    if (v > 0 && v <= 180) candidates.push(v);
  }

  if (!candidates.length) return null;
  return Math.max(...candidates);
};

export type LongVideoLevel = "none" | "warn" | "high" | "over";

export type LongVideoEstimate = {
  minutes: number;
  isLong: boolean;
  overLimit: boolean;
  level: LongVideoLevel;
  /** Indicative Claude token usage across planning, script, layers, QC, and iterations. */
  estTokensMin: number;
  estTokensMax: number;
  /** Indicative USD API cost (Davin orchestrator tokens). */
  estUsdMin: number;
  estUsdMax: number;
  /** Indicative platform credit range when mostly using motion graphics + narration + uploaded media. */
  estCreditsMotionMin: number;
  estCreditsMotionMax: number;
  /** Indicative platform credit range if generating many AI video clips (5–8 s per clip). */
  estCreditsAiVideoMin: number;
  estCreditsAiVideoMax: number;
  renderNoteKm: string;
  renderNoteEn: string;
};

const roundK = (n: number) => Math.max(1000, Math.round(n / 1000) * 1000);
const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Rough resource/cost warning for prompts requesting a given video duration.
 * Never used for billing (the ledger and approved plan hold exact numbers).
 */
export const estimateLongVideo = (minutes: number, promptChars = 0, attachmentChars = 0): LongVideoEstimate => {
  const m = Math.max(0, Math.round(minutes));
  const extraInputTokens = Math.ceil((Math.max(0, promptChars) + Math.max(0, attachmentChars)) / 3.5);
  const estTokensMin = roundK(m * 18_000 + extraInputTokens * 2);
  const estTokensMax = roundK(m * 45_000 + extraInputTokens * 4);
  // Rough blended price around $4/M input & $20/M output (~$8–$10/M blended with caching/thinking)
  const estUsdMin = round2((estTokensMin / 1_000_000) * 7);
  const estUsdMax = round2((estTokensMax / 1_000_000) * 12);
  // Motion graphics + TTS + uploaded media vs heavy AI video generation (roughly 10–12 clips/min)
  const estCreditsMotionMin = Math.round(m * 5);
  const estCreditsMotionMax = Math.round(m * 25);
  const estCreditsAiVideoMin = Math.round(m * 120);
  const estCreditsAiVideoMax = Math.round(m * 300);

  if (m > MAX_VIDEO_DURATION_MIN) {
    return {
      minutes: m,
      isLong: true,
      overLimit: true,
      level: "over",
      estTokensMin,
      estTokensMax,
      estUsdMin,
      estUsdMax,
      estCreditsMotionMin,
      estCreditsMotionMax,
      estCreditsAiVideoMin,
      estCreditsAiVideoMax,
      renderNoteKm: `លើសដែនកំណត់ ${MAX_VIDEO_DURATION_MIN} នាទី — សូមបំបែកជាផ្នែកៗ (5–30 នាទីក្នុងមួយផ្នែក)។`,
      renderNoteEn: `Above the ${MAX_VIDEO_DURATION_MIN}-minute limit — split into parts (5–30 minutes each).`,
    };
  }

  const isLong = m >= LONG_VIDEO_THRESHOLD_MIN;
  const level: LongVideoLevel = !isLong ? "none" : m >= 10 ? "high" : "warn";
  const renderNoteKm =
    m >= 20
      ? "Render 1080p/4K អាចចំណាយពេល 20–90+ នាទីលើ CPU — ណែនាំសាកល្បង Draft 540p មុន។"
      : m >= 10
        ? "Render 1080p/4K អាចចំណាយពេល 10–45+ នាទីលើ CPU — ណែនាំសាកល្បង Draft 540p មុន។"
        : "Render 1080p អាចចំណាយពេលប្រហែល 3–15 នាទី — ណែនាំពិនិត្យ Draft 540p មុន។";
  const renderNoteEn =
    m >= 20
      ? "1080p/4K rendering may take 20–90+ min on CPU — preview in Draft 540p first."
      : m >= 10
        ? "1080p/4K rendering may take 10–45+ min on CPU — preview in Draft 540p first."
        : "1080p rendering may take ~3–15 min — preview in Draft 540p first.";

  return {
    minutes: m,
    isLong,
    overLimit: false,
    level,
    estTokensMin,
    estTokensMax,
    estUsdMin,
    estUsdMax,
    estCreditsMotionMin,
    estCreditsMotionMax,
    estCreditsAiVideoMin,
    estCreditsAiVideoMax,
    renderNoteKm,
    renderNoteEn,
  };
};
