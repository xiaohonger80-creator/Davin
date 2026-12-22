import type { Layer } from "./composition";

/**
 * Which colours of a layer a person can pick in the Studio, with the engine's defaults (what the video shows when
 * the prop is not set). Keep the defaults in step with packages/engine/src/builtins.tsx and templates/*.tsx.
 */
export type ColourField = {
  key: string;
  /** i18n key for the label (packages/ui/src/i18n.ts). */
  labelKey: string;
  kind: "color" | "colors";
  def: string | string[];
};

const f = (key: string, labelKey: string, def: string): ColourField => ({ key, labelKey, kind: "color", def });
const list = (key: string, labelKey: string, def: string[]): ColourField => ({ key, labelKey, kind: "colors", def });

export const colourFields = (layer: Pick<Layer, "type" | "component">): ColourField[] => {
  switch (layer.type) {
    case "text":
      return [f("color", "col.text", "#FFFFFF"), f("background", "col.textBox", "transparent")];
    case "caption":
      return [f("color", "col.caption", "#FFFFFF"), f("background", "col.captionBox", "rgba(10,12,30,0.85)")];
    case "shape":
      return [f("fill", "col.fill", "rgba(255,255,255,0.1)")];
    case "gradient":
      return [list("colors", "col.gradient", ["#0B1026", "#1A1446", "#3A1650"]), f("glow", "col.glow", "rgba(168,85,247,0.28)")];
    case "video":
      return [f("border", "col.border", "transparent")];
    case "code":
      switch (layer.component) {
        case "builtin:GradientTitle":
          return [list("colors", "col.titleGradient", ["#38BDF8", "#A78BFA", "#F472B6"]), f("subtitleColor", "col.subtitle", "rgba(220,225,255,0.75)")];
        case "builtin:GlassCard":
          return [f("fill", "col.cardFill", "rgba(30,36,70,0.55)"), f("accent", "col.border", "rgba(120,140,255,0.35)"), f("textColor", "col.text", "#FFFFFF")];
        case "builtin:BarChart":
          return [list("colors", "col.bars", ["#38BDF8", "#8B7CF6", "#A78BFA", "#EC4899", "#34D399"]), f("textColor", "col.values", "#FFFFFF"), f("labelColor", "col.labels", "rgba(230,235,255,0.85)")];
        default:
          return [];
      }
    default:
      return [];
  }
};

/** Quick picks: neutrals, the app palette, and Khmer-flag blue/red. */
export const COLOUR_SWATCHES = [
  "#FFFFFF", "#000000", "#0B0F1A", "#1F2937", "#FDE68A", "#FACC15", "#F97316", "#EF4444",
  "#E11D48", "#EC4899", "#A855F7", "#7C5CFF", "#032EA1", "#38BDF8", "#14B8A6", "#22C55E",
];

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const hex2 = (n: number) => Math.round(n).toString(16).padStart(2, "0");

/** Split a CSS colour into #rrggbb + alpha (0–1). Named colours other than "transparent" give null. */
export const toHexAlpha = (css: string): { hex: string; alpha: number } | null => {
  const s = css.trim().toLowerCase();
  if (s === "transparent") return { hex: "#000000", alpha: 0 };
  let m = /^#([0-9a-f]{3,4})$/.exec(s);
  if (m) {
    const [r, g, b, a] = m[1]!.split("").map((c) => parseInt(c + c, 16));
    return { hex: `#${hex2(r!)}${hex2(g!)}${hex2(b!)}`, alpha: a === undefined ? 1 : a / 255 };
  }
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/.exec(s);
  if (m) return { hex: `#${m[1]}`, alpha: m[2] ? parseInt(m[2], 16) / 255 : 1 };
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+)(%?))?\s*\)$/.exec(s);
  if (m) {
    const a = m[4] === undefined ? 1 : m[5] ? Number(m[4]) / 100 : Number(m[4]);
    return { hex: `#${hex2(Number(m[1]))}${hex2(Number(m[2]))}${hex2(Number(m[3]))}`, alpha: clamp01(a) };
  }
  return null;
};

/** #rrggbb when opaque, else #rrggbbaa; fully transparent gives "transparent". */
export const fromHexAlpha = (hex: string, alpha: number): string => {
  const a = clamp01(alpha);
  if (a === 0) return "transparent";
  return a >= 0.999 ? hex.toUpperCase() : `${hex.toUpperCase()}${hex2(a * 255).toUpperCase()}`;
};
