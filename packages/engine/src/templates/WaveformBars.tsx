import React from "react";
import { z } from "zod";
import { useCurrentFrame, useVideoConfig } from "remotion";

export const schema = z.object({
  bars: z.number().int().min(4).max(64).default(24),
  color: z.string().default("#38BDF8"),
  secondaryColor: z.string().default("#C084FC"),
});

export default function WaveformBars(props: z.infer<typeof schema>) {
  const { bars, color, secondaryColor } = schema.parse(props);
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const items = Array.from({ length: bars }, (_, i) => {
    const wave =
      0.45 +
      0.32 * Math.sin(t * 5.2 + i * 0.65) +
      0.18 * Math.cos(t * 3.1 - i * 0.9);
    const pct = Math.max(12, Math.min(98, wave * 100));
    return pct;
  });
  return (
    <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
      {items.map((h, i) => (
        <div
          key={i}
          style={{
            flex: 1,
            height: `${h}%`,
            borderRadius: 999,
            background: `linear-gradient(180deg, ${color}, ${secondaryColor})`,
          }}
        />
      ))}
    </div>
  );
}
