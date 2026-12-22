import React from "react";
import { z } from "zod";
import { useCurrentFrame, useVideoConfig, spring } from "remotion";
import { KhmerText } from "../KhmerText";

export const schema = z.object({
  value: z.string(),
  label: z.string().optional(),
  accent: z.string().default("#F59E0B"),
  fill: z.string().default("rgba(245,158,11,0.18)"),
  textColor: z.string().default("#FFFFFF"),
});

export default function StatBadge(props: z.infer<typeof schema>) {
  const { value, label, accent, fill, textColor } = schema.parse(props);
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const p = spring({ frame, fps, config: { damping: 12, stiffness: 150 } });
  const scale = 0.8 + 0.2 * p;
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        background: fill,
        border: `3px solid ${accent}`,
        borderRadius: 28,
        padding: "16px 24px",
        boxSizing: "border-box",
        transform: `scale(${scale})`,
        opacity: Math.min(1, p * 1.4),
        boxShadow: "0 16px 40px rgba(0,0,0,0.35)",
      }}
    >
      <KhmerText as="div" text={value} style={{ color: accent, fontSize: 64, fontWeight: 800, lineHeight: 1.25, textAlign: "center" }} />
      {label ? (
        <KhmerText as="div" text={label} style={{ color: textColor, fontSize: 28, fontWeight: 600, marginTop: 6, textAlign: "center" }} />
      ) : null}
    </div>
  );
}
