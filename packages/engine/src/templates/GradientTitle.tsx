import React from "react";
import { z } from "zod";
import { useCurrentFrame, useVideoConfig, interpolate } from "remotion";
import { KhmerText } from "../KhmerText";
import { FONT_LATIN } from "../fonts";

export const schema = z.object({
  text: z.string(),
  subtitle: z.string().optional(),
  fontSize: z.number().default(96),
  colors: z.array(z.string()).default(["#38BDF8", "#A78BFA", "#F472B6"]),
  align: z.enum(["left", "center", "right"]).default("center"),
  subtitleColor: z.string().default("rgba(220,225,255,0.75)"),
});

export default function GradientTitle(props: z.infer<typeof schema>) {
  const { text, subtitle, fontSize, colors, align, subtitleColor } = schema.parse(props);
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  // Slow shimmer across the gradient, defined in seconds so it is fps-independent.
  const shift = interpolate(t % 6, [0, 6], [0, 200]);
  const subOpacity = interpolate(t, [0.4, 0.9], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  return (
    <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "center", textAlign: align }}>
      <KhmerText
        as="div"
        text={text}
        style={{
          fontSize,
          fontWeight: 700,
          backgroundImage: `linear-gradient(90deg, ${colors.join(", ")}, ${colors[0]})`,
          backgroundSize: "200% 100%",
          backgroundPosition: `${shift}% 0`,
          WebkitBackgroundClip: "text",
          backgroundClip: "text",
          color: "transparent",
          lineHeight: 1.7,
        }}
      />
      {subtitle ? (
        <div style={{ fontFamily: FONT_LATIN, fontSize: fontSize * 0.26, color: subtitleColor, fontWeight: 600, opacity: subOpacity, letterSpacing: 1 }}>
          {subtitle}
        </div>
      ) : null}
    </div>
  );
}
