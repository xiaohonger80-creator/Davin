import React from "react";
import { z } from "zod";
import { useCurrentFrame, useVideoConfig, spring } from "remotion";
import { KhmerText } from "../KhmerText";
import { FONT_LATIN } from "../fonts";

export const schema = z.object({
  title: z.string(),
  subtitle: z.string().optional(),
  accent: z.string().default("#F59E0B"),
  fill: z.string().default("rgba(10,14,34,0.88)"),
  textColor: z.string().default("#FFFFFF"),
});

export default function LowerThird(props: z.infer<typeof schema>) {
  const { title, subtitle, accent, fill, textColor } = schema.parse(props);
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const p = spring({ frame, fps, config: { damping: 16, stiffness: 120 } });
  const tx = (1 - p) * -60;
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        alignItems: "center",
        opacity: Math.min(1, p * 1.2),
        transform: `translateX(${tx}px)`,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "stretch",
          background: fill,
          borderRadius: 16,
          overflow: "hidden",
          boxShadow: "0 14px 40px rgba(0,0,0,0.4)",
          border: "1px solid rgba(255,255,255,0.14)",
          maxWidth: "100%",
        }}
      >
        <div style={{ width: 10, background: accent, flexShrink: 0 }} />
        <div style={{ padding: "14px 26px", minWidth: 0 }}>
          <KhmerText as="div" text={title} style={{ color: textColor, fontSize: 38, fontWeight: 700, lineHeight: 1.45 }} />
          {subtitle ? (
            <div style={{ fontFamily: FONT_LATIN, color: "rgba(255,255,255,0.78)", fontSize: 22, fontWeight: 500, marginTop: 2 }}>
              {subtitle}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
