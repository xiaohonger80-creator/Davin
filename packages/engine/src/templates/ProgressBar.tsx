import React from "react";
import { z } from "zod";
import { useCurrentFrame, useVideoConfig } from "remotion";

export const schema = z.object({
  color: z.string().default("#8B5CF6"),
  trackColor: z.string().default("rgba(255,255,255,0.18)"),
  radius: z.number().default(999),
});

export default function ProgressBar(props: z.infer<typeof schema>) {
  const { color, trackColor, radius } = schema.parse(props);
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const pct = Math.max(0, Math.min(100, (frame / Math.max(1, durationInFrames - 1)) * 100));
  return (
    <div style={{ width: "100%", height: "100%", background: trackColor, borderRadius: radius, overflow: "hidden" }}>
      <div style={{ width: `${pct}%`, height: "100%", background: color, borderRadius: radius }} />
    </div>
  );
}
