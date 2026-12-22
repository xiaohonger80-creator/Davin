/** Khmer text helpers (master prompt §6 of the animator prompt, §16.6 rule 6). */

const ZWSP = "\u200B";

/** Normalize to NFC so stacked consonants (្រ ្ម ្យ ្វ) and vowels render consistently. */
export const normalizeKhmer = (text: string): string => text.normalize("NFC");

/**
 * Khmer has no spaces between words. Insert zero-width spaces at word boundaries
 * so the browser can wrap lines without breaking a cluster.
 */
export const insertKhmerBreaks = (text: string): string => {
  const normalized = normalizeKhmer(text);
  const Seg = (Intl as unknown as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
  if (!Seg) return normalized;
  const seg = new Seg("km", { granularity: "word" });
  let out = "";
  for (const part of seg.segment(normalized)) {
    out += part.segment;
    if (part.isWordLike && /[\u1780-\u17FF]/.test(part.segment)) out += ZWSP;
  }
  return out.replace(new RegExp(`${ZWSP}(\\s)`, "g"), "$1").replace(new RegExp(`${ZWSP}$`), "");
};

const KHMER_DIGITS = ["០", "១", "២", "៣", "៤", "៥", "៦", "៧", "៨", "៩"];

export const toKhmerDigits = (input: string | number): string =>
  String(input).replace(/[0-9]/g, (d) => KHMER_DIGITS[Number(d)]!);

export const hasKhmer = (text: string): boolean => /[\u1780-\u17FF\u19E0-\u19FF]/.test(text);
