import React from "react";
import { z } from "zod";
import { useCurrentFrame, useVideoConfig, spring } from "remotion";
import { KhmerText } from "../KhmerText";

export const schema = z.object({
  text: z.string(),
  subtext: z.string().optional(),
  accent: z.string().default("#F59E0B"),
  textColor: z.string().default("#0F172A"),
});

export default function CtaButton(props: z.infer<typeof schema>) {
  const { text, subtext, accent, textColor } = schema.parse(props);
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const pop = spring({ frame, fps, config: { damping: 12, stiffness: 140 } });
  const pulse = 1 + 0.03 * Math.sin(t * 4);
  return (
    <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 12 }}>
      <div
        style={{
          background: accent,
          borderRadius: 999,
          padding: "20px 56px",
          transform: `scale(${pop * pulse})`,
          boxShadow: "0 18px 46px rgba(0,0,0,0.45)",
        }}
      >
        <KhmerText as="div" text={text} style={{ color: textColor, fontSize: 48, fontWeight: 800, textAlign: "center" }} />
      </div>
      {subtext ? <KhmerText as="div" text={subtext} style={{ color: "#FFFFFF", fontSize: 28, fontWeight: 600, textAlign: "center" }} /> : null}
    </div>
  );
}
