import type React from "react";
import { ease, sampleKeyframes, type AnimPreset, type Layer } from "@kvaos/shared";

type Resolved = {
  x: number;
  y: number;
  scale: number;
  rotate: number;
  opacity: number;
  clipRight: number; // 0..100 (% hidden from the right) for wipe
};

const applyPreset = (r: Resolved, preset: AnimPreset | undefined, p: number) => {
  if (!preset || preset.type === "none") return;
  const k = ease("easeOut", p); // 0 = hidden, 1 = fully shown
  switch (preset.type) {
    case "fade":
      r.opacity *= k;
      break;
    case "slideUp":
      r.opacity *= k;
      r.y += (1 - k) * 40;
      break;
    case "slideDown":
      r.opacity *= k;
      r.y -= (1 - k) * 40;
      break;
    case "slideLeft":
      r.opacity *= k;
      r.x += (1 - k) * 80;
      break;
    case "slideRight":
      r.opacity *= k;
      r.x -= (1 - k) * 80;
      break;
    case "pop": {
      // Slight overshoot: 0.85 -> 1.03 -> 1.
      const s = p < 0.7 ? 0.85 + (1.03 - 0.85) * ease("easeOut", p / 0.7) : 1.03 - 0.03 * ease("easeInOut", (p - 0.7) / 0.3);
      r.opacity *= Math.min(1, p * 2.5);
      r.scale *= s;
      break;
    }
    case "wipe":
      r.clipRight = Math.max(r.clipRight, (1 - k) * 100);
      break;
  }
};

/**
 * Colour looks. These are CSS-filter approximations of common LUTs (warm, teal & orange, …), so they look the same
 * in the Player and in the render. Intensity 0..1 blends from neutral to the full look.
 */
const LOOKS: Record<string, Array<[string, number, number]>> = {
  // [filter, neutral value, full value]
  warm: [["sepia", 0, 0.25], ["saturate", 1, 1.15], ["hue-rotate", 0, -8]],
  cool: [["saturate", 1, 0.95], ["hue-rotate", 0, 12], ["brightness", 1, 1.02]],
  teal_orange: [["contrast", 1, 1.12], ["saturate", 1, 1.25], ["hue-rotate", 0, -6], ["sepia", 0, 0.12]],
  bw: [["grayscale", 0, 1], ["contrast", 1, 1.1]],
  vintage: [["sepia", 0, 0.45], ["contrast", 1, 0.9], ["brightness", 1, 1.05], ["saturate", 1, 0.85]],
  vivid: [["saturate", 1, 1.45], ["contrast", 1, 1.08]],
  film: [["contrast", 1, 0.92], ["saturate", 1, 0.9], ["sepia", 0, 0.15], ["brightness", 1, 1.03]],
};

const UNIT: Record<string, string> = { blur: "px", "hue-rotate": "deg" };

export const layerFilter = (layer: Layer): string | undefined => {
  const parts: string[] = [];
  if (layer.lut) {
    const k = layer.lut.intensity ?? 1;
    for (const [f, n, full] of LOOKS[layer.lut.name] ?? []) parts.push(`${f}(${(n + (full - n) * k).toFixed(3)}${UNIT[f] ?? ""})`);
  }
  for (const e of layer.effects ?? []) {
    const f = e.type === "hue" ? "hue-rotate" : e.type;
    parts.push(`${f}(${e.value}${UNIT[f] ?? ""})`);
  }
  return parts.length ? parts.join(" ") : undefined;
};

/**
 * Style for a layer at time t seconds (relative to the layer start).
 * Order: base transform -> keyframes -> enter -> exit.
 */
export const layerStyle = (layer: Layer, t: number): React.CSSProperties => {
  const base = layer.transform ?? {};
  const kf = layer.keyframes ?? {};
  const r: Resolved = {
    x: sampleKeyframes(kf.x ?? [], t, base.x ?? 0),
    y: sampleKeyframes(kf.y ?? [], t, base.y ?? 0),
    scale: sampleKeyframes(kf.scale ?? [], t, base.scale ?? 1),
    rotate: sampleKeyframes(kf.rotate ?? [], t, base.rotate ?? 0),
    opacity: sampleKeyframes(kf.opacity ?? [], t, base.opacity ?? 1),
    clipRight: 0,
  };
  if (layer.enter) applyPreset(r, layer.enter, t / layer.enter.durationSec);
  if (layer.exit) applyPreset(r, layer.exit, (layer.durationSec - t) / layer.exit.durationSec);

  const box = layer.box;
  const filter = layerFilter(layer);
  return {
    filter,
    position: "absolute",
    left: box ? box.x : 0,
    top: box ? box.y : 0,
    width: box ? box.width : "100%",
    height: box ? box.height : "100%",
    transform: `translate(${r.x}px, ${r.y}px) scale(${r.scale}) rotate(${r.rotate}deg)`,
    opacity: Math.max(0, Math.min(1, r.opacity)),
    clipPath: r.clipRight > 0 ? `inset(0 ${r.clipRight}% 0 0)` : undefined,
    mixBlendMode: layer.blendMode as React.CSSProperties["mixBlendMode"],
  };
};
