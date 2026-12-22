import React from "react";
import { z } from "zod";
import { useCurrentFrame, useVideoConfig, interpolate } from "remotion";
import { KhmerText } from "../KhmerText";

export const schema = z.object({
  quote: z.string(),
  author: z.string().optional(),
  accent: z.string().default("#38BDF8"),
  fill: z.string().default("rgba(15,23,42,0.72)"),
  textColor: z.string().default("#FFFFFF"),
});

export default function QuoteCard(props: z.infer<typeof schema>) {
  const { quote, author, accent, fill, textColor } = schema.parse(props);
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const opacity = interpolate(t, [0, 0.45], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        background: fill,
        borderLeft: `8px solid ${accent}`,
        borderRadius: 20,
        padding: "28px 36px",
        boxSizing: "border-box",
        boxShadow: "0 20px 50px rgba(0,0,0,0.35)",
        opacity,
      }}
    >
      <div style={{ color: accent, fontSize: 64, lineHeight: 0.7, fontWeight: 900, marginBottom: 10 }}>“</div>
      <KhmerText as="div" text={quote} style={{ color: textColor, fontSize: 40, fontWeight: 600, lineHeight: 1.55 }} />
      {author ? (
        <KhmerText as="div" text={`— ${author}`} style={{ color: accent, fontSize: 28, fontWeight: 700, marginTop: 18 }} />
      ) : null}
    </div>
  );
}
