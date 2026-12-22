import React from "react";
import { z } from "zod";
import { useCurrentFrame, useVideoConfig, interpolate } from "remotion";
import { KhmerText } from "../KhmerText";

export const schema = z.object({
  number: z.string().default("01"),
  title: z.string(),
  accent: z.string().default("#8B5CF6"),
  fill: z.string().default("rgba(15,23,42,0.86)"),
  textColor: z.string().default("#FFFFFF"),
});

export default function ChapterBanner(props: z.infer<typeof schema>) {
  const { number, title, accent, fill, textColor } = schema.parse(props);
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const opacity = interpolate(t, [0, 0.35], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const x = interpolate(t, [0, 0.4], [-32, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  return (
    <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", opacity, transform: `translateX(${x}px)` }}>
      <div
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 16,
          background: fill,
          borderRadius: 999,
          padding: "10px 26px 10px 12px",
          border: `2px solid ${accent}`,
          boxShadow: "0 10px 30px rgba(0,0,0,0.35)",
          maxWidth: "100%",
        }}
      >
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            minWidth: 54,
            height: 54,
            borderRadius: 999,
            background: accent,
            color: "#0B1020",
            fontSize: 26,
            fontWeight: 800,
          }}
        >
          {number}
        </span>
        <KhmerText as="span" text={title} style={{ color: textColor, fontSize: 32, fontWeight: 700 }} />
      </div>
    </div>
  );
}
