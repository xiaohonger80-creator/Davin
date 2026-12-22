import React from "react";
import { Img, OffthreadVideo, useCurrentFrame, useVideoConfig } from "remotion";
import { toFrames, type Layer } from "@kvaos/shared";
import { KhmerText } from "./KhmerText";
import { resolveSrc } from "./assets";

type P = { layer: Layer; assetBaseUrl: string };
const prop = <T,>(layer: Layer, key: string, fallback: T): T =>
  (layer.props?.[key] as T | undefined) ?? fallback;

export const VideoLayer: React.FC<P> = ({ layer, assetBaseUrl }) => {
  const { fps } = useVideoConfig();
  const radius = prop(layer, "radius", 0);
  const border = prop<string | undefined>(layer, "border", undefined);
  return (
    <div style={{ width: "100%", height: "100%", borderRadius: radius, overflow: "hidden", border: border ? `2px solid ${border}` : undefined, boxSizing: "border-box" }}>
      <OffthreadVideo
        src={resolveSrc(layer.src, assetBaseUrl)}
        trimBefore={layer.trimStartSec ? toFrames(layer.trimStartSec, fps) : undefined}
        playbackRate={layer.playbackRate ?? 1}
        volume={layer.volume ?? 1}
        muted={(layer.volume ?? 1) === 0}
        style={{ width: "100%", height: "100%", objectFit: layer.fit ?? "cover" }}
      />
    </div>
  );
};

export const ImageLayer: React.FC<P> = ({ layer, assetBaseUrl }) => (
  <Img
    src={resolveSrc(layer.src, assetBaseUrl)}
    style={{ width: "100%", height: "100%", objectFit: layer.fit ?? "cover", borderRadius: prop(layer, "radius", 0) }}
  />
);

export const TextLayer: React.FC<P> = ({ layer }) => {
  const align = prop<"left" | "center" | "right">(layer, "align", "center");
  const justify = align === "left" ? "flex-start" : align === "right" ? "flex-end" : "center";
  const fontSize = prop(layer, "fontSize", 64);
  // Optional box behind the text (e.g. a highlight pill); none by default.
  const background = prop<string | undefined>(layer, "background", undefined);
  return (
  <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: justify, textAlign: align }}>
    <KhmerText
      text={prop(layer, "text", "")}
      style={{
        fontSize,
        color: prop(layer, "color", "#FFFFFF"),
        fontWeight: prop(layer, "fontWeight", prop(layer, "weight", 700)),
        textShadow: prop<string | undefined>(layer, "shadow", "0 4px 24px rgba(0,0,0,0.35)"),
        ...(background && background !== "transparent"
          ? { background, borderRadius: Math.round(fontSize * 0.3), padding: `${Math.round(fontSize * 0.12)}px ${Math.round(fontSize * 0.4)}px` }
          : {}),
      }}
    />
  </div>
  );
};

type CaptionLine = { startSec: number; endSec: number; text: string };

/** Sentence captions in a bottom pill. Times are relative to the layer start. */
export const CaptionLayer: React.FC<P> = ({ layer }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const lines = prop<CaptionLine[]>(layer, "lines", []);
  const line = lines.find((l) => t >= l.startSec && t < l.endSec);
  if (!line) return null;
  const fadeIn = Math.min(1, (t - line.startSec) / 0.15);
  return (
    <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center" }}>
      <div style={{ background: prop(layer, "background", "rgba(10,12,30,0.85)"), borderRadius: 16, padding: "10px 28px", opacity: fadeIn, maxWidth: "100%" }}>
        <KhmerText as="div" text={line.text} style={{ color: prop(layer, "color", "#FFFFFF"), fontSize: prop(layer, "fontSize", 40), textAlign: "center" }} />
      </div>
    </div>
  );
};

export const ShapeLayer: React.FC<P> = ({ layer }) => (
  <div
    style={{
      width: "100%",
      height: "100%",
      background: prop(layer, "fill", "rgba(255,255,255,0.1)"),
      borderRadius: prop<"rect" | "circle">(layer, "shape", "rect") === "circle" ? "50%" : prop(layer, "radius", 0),
      border: prop<string | undefined>(layer, "border", undefined),
    }}
  />
);

/** Linear gradient with an optional slowly drifting glow (period 30 s). */
export const GradientLayer: React.FC<P> = ({ layer }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const colors = prop<string[]>(layer, "colors", ["#0B1026", "#1A1446", "#3A1650"]);
  const angle = prop(layer, "angle", 135);
  const drift = prop(layer, "drift", false);
  const glow = prop(layer, "glow", "rgba(168,85,247,0.28)");
  const gx = 75 + (drift ? 10 * Math.sin((2 * Math.PI * t) / 30) : 0);
  const gy = 80 + (drift ? 8 * Math.cos((2 * Math.PI * t) / 30) : 0);
  return (
    <div style={{ width: "100%", height: "100%", background: `linear-gradient(${angle}deg, ${colors.join(", ")})` }}>
      <div style={{ width: "100%", height: "100%", background: `radial-gradient(circle at ${gx}% ${gy}%, ${glow}, transparent 55%)` }} />
    </div>
  );
};
