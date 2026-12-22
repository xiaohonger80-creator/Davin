import React from "react";
import { z } from "zod";
import { useCurrentFrame, useVideoConfig, interpolate, spring } from "remotion";
import { KhmerText } from "../KhmerText";

export const schema = z.object({
  values: z.array(z.number()).min(1),
  labels: z.array(z.string()).default([]),
  colors: z.array(z.string()).default(["#38BDF8", "#8B7CF6", "#A78BFA", "#EC4899", "#34D399"]),
  /** Seconds before the first bar starts growing, and the gap between bars. */
  delaySec: z.number().default(0.2),
  staggerSec: z.number().default(0.12),
  showValues: z.boolean().default(true),
  /** Colour of the value numbers and the labels under the bars. */
  textColor: z.string().default("#FFFFFF"),
  labelColor: z.string().default("rgba(230,235,255,0.85)"),
});

export default function BarChart(props: z.infer<typeof schema>) {
  const { values, labels, colors, delaySec, staggerSec, showValues, textColor, labelColor } = schema.parse(props);
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const max = Math.max(...values, 0.0001);
  return (
    <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "flex-end", justifyContent: "space-around", gap: 24 }}>
      {values.map((v, i) => {
        const startSec = delaySec + i * staggerSec;
        const grow = spring({ frame: frame - Math.round(startSec * fps), fps, config: { damping: 200 } });
        const labelOpacity = interpolate(t, [startSec + 0.3, startSec + 0.6], [0, 1], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        });
        return (
          <div key={i} style={{ flex: 1, height: "100%", display: "flex", flexDirection: "column", justifyContent: "flex-end", alignItems: "center" }}>
            {showValues ? (
              <div style={{ color: textColor, fontSize: 30, fontWeight: 700, opacity: labelOpacity, marginBottom: 8, fontFamily: "Inter, sans-serif" }}>
                {v}
              </div>
            ) : null}
            <div
              style={{
                width: "70%",
                height: `${(v / max) * 72 * grow}%`,
                background: colors[i % colors.length],
                borderRadius: 12,
                boxShadow: `0 0 24px ${colors[i % colors.length]}55`,
              }}
            />
            <KhmerText as="div" text={labels[i] ?? ""} style={{ color: labelColor, fontSize: 28, marginTop: 10, opacity: labelOpacity }} />
          </div>
        );
      })}
    </div>
  );
}
