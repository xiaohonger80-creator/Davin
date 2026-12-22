import React from "react";
import * as Remotion from "remotion";
import * as JsxRuntime from "react/jsx-runtime";
import { z } from "zod";
import GradientTitle, { schema as gradientTitleSchema } from "./templates/GradientTitle";
import BarChart, { schema as barChartSchema } from "./templates/BarChart";
import GlassCard, { schema as glassCardSchema } from "./templates/GlassCard";
import LowerThird, { schema as lowerThirdSchema } from "./templates/LowerThird";
import StatBadge, { schema as statBadgeSchema } from "./templates/StatBadge";
import ChapterBanner, { schema as chapterBannerSchema } from "./templates/ChapterBanner";
import QuoteCard, { schema as quoteCardSchema } from "./templates/QuoteCard";
import ProgressBar, { schema as progressBarSchema } from "./templates/ProgressBar";
import CtaButton, { schema as ctaButtonSchema } from "./templates/CtaButton";
import WaveformBars, { schema as waveformBarsSchema } from "./templates/WaveformBars";
import { KhmerText } from "./KhmerText";

export type LayerModule = {
  default: React.ComponentType<Record<string, unknown>>;
  schema?: z.ZodTypeAny;
};

/** Built-in code templates, referenced as component "builtin:<Name>". */
export const BUILTIN_TEMPLATES: Record<string, LayerModule> = {
  GradientTitle: { default: GradientTitle as LayerModule["default"], schema: gradientTitleSchema },
  BarChart: { default: BarChart as LayerModule["default"], schema: barChartSchema },
  GlassCard: { default: GlassCard as LayerModule["default"], schema: glassCardSchema },
  LowerThird: { default: LowerThird as LayerModule["default"], schema: lowerThirdSchema },
  StatBadge: { default: StatBadge as LayerModule["default"], schema: statBadgeSchema },
  ChapterBanner: { default: ChapterBanner as LayerModule["default"], schema: chapterBannerSchema },
  QuoteCard: { default: QuoteCard as LayerModule["default"], schema: quoteCardSchema },
  ProgressBar: { default: ProgressBar as LayerModule["default"], schema: progressBarSchema },
  CtaButton: { default: CtaButton as LayerModule["default"], schema: ctaButtonSchema },
  WaveformBars: { default: WaveformBars as LayerModule["default"], schema: waveformBarsSchema },
};

/**
 * Modules a compiled code layer may import (Layer Code Rule 8). Anything else throws.
 * "@kvaos/engine/ui" gives layers the shared UI kit (KhmerText for now).
 */
const ALLOWED_MODULES: Record<string, unknown> = {
  react: React,
  "react/jsx-runtime": JsxRuntime,
  remotion: Remotion,
  zod: { z, default: z },
  "@kvaos/engine/ui": { KhmerText },
};

const cache = new Map<string, LayerModule>();

/**
 * Evaluate a code layer compiled by esbuild to CommonJS (see apps/worker compileLayer).
 * The code was already checked by the Layer Code Rules lint before compilation.
 */
export const evaluateCompiledLayer = (key: string, code: string): LayerModule => {
  const cacheKey = `${key}:${code.length}:${hash(code)}`;
  const hit = cache.get(cacheKey);
  if (hit) return hit;
  const module = { exports: {} as Record<string, unknown> };
  const requireShim = (name: string) => {
    if (name in ALLOWED_MODULES) return ALLOWED_MODULES[name];
    throw new Error(`Code layer "${key}" imports "${name}", which is not allowed.`);
  };
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  const fn = new Function("require", "module", "exports", code);
  fn(requireShim, module, module.exports);
  const exported = module.exports as Partial<LayerModule>;
  if (typeof exported.default !== "function") {
    throw new Error(`Code layer "${key}" has no default export component.`);
  }
  const mod: LayerModule = { default: exported.default, schema: exported.schema };
  cache.set(cacheKey, mod);
  return mod;
};

const hash = (s: string): number => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return h;
};

export const resolveLayerModule = (
  component: string,
  compiledLayers: Record<string, string> | undefined,
): LayerModule => {
  if (component.startsWith("builtin:")) {
    const name = component.slice("builtin:".length);
    const mod = BUILTIN_TEMPLATES[name];
    if (!mod) throw new Error(`Unknown built-in template "${name}".`);
    return mod;
  }
  const code = compiledLayers?.[component];
  if (!code) throw new Error(`Code layer "${component}" was not compiled. Run code_check first.`);
  return evaluateCompiledLayer(component, code);
};
