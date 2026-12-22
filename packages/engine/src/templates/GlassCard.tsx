import React from "react";
import { z } from "zod";
import { KhmerText } from "../KhmerText";

export const schema = z.object({
  label: z.string().optional(),
  accent: z.string().default("rgba(120,140,255,0.35)"),
  radius: z.number().default(22),
  /** Card fill and label colour. */
  fill: z.string().default("rgba(30,36,70,0.55)"),
  textColor: z.string().default("#FFFFFF"),
});

export default function GlassCard(props: z.infer<typeof schema>) {
  const { label, accent, radius, fill, textColor } = schema.parse(props);
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        borderRadius: radius,
        background: fill,
        border: `2px solid ${accent}`,
        boxShadow: "inset 0 0 40px rgba(120,140,255,0.08), 0 20px 60px rgba(0,0,0,0.35)",
        padding: "22px 30px",
        boxSizing: "border-box",
      }}
    >
      {label ? <KhmerText as="div" text={label} style={{ color: textColor, fontSize: 34, fontWeight: 700 }} /> : null}
    </div>
  );
}
