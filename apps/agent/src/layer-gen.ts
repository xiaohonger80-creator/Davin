/**
 * Generates clean, deterministic, Khmer-safe Remotion TSX layer components on demand for Davin's
 * built-in mode (strictly passing the Layer Code Rules ESLint + esbuild check in compileLayer).
 */

export type GeneratedLayer = {
  name: string;
  componentPath: string;
  kind: "ring" | "ribbon" | "frame" | "badge";
  code: string;
  descriptionKm: string;
  descriptionEn: string;
};

export const wantsCustomLayer = (text: string): boolean =>
  /\b(draw|custom\s+layer|new\s+layer|ring|stat\s*ring|ribbon|banner|sticker|seal|neon\s+frame|custom\s+badge|custom\s+frame|custom\s+sticker|watermark\s+badge)\b|គូរថ្មី|គូរ|រង្វង់|បដា|ស៊ុមភ្លើង|ត្រា|ស្លាកថ្មី/i.test(
    text,
  );

export const generateCustomLayer = (prompt: string, accent = "#F59E0B"): GeneratedLayer => {
  const s = prompt.toLowerCase();
  const safeAccent = /^#[0-9a-f]{6}$/i.test(accent) ? accent : "#F59E0B";

  if (/\bring\b|stat\s*ring|រង្វង់|ភាគរយ/i.test(s)) {
    const name = "CustomRingBadge";
    return {
      name,
      componentPath: `layers/${name}.tsx`,
      kind: "ring",
      descriptionKm: "រង្វង់ Stat Ring មានចលនាបំពេញតាម frame",
      descriptionEn: "Animated circular stat ring",
      code: `import React from "react";
import { z } from "zod";
import { useCurrentFrame, useVideoConfig, interpolate } from "remotion";
import { KhmerText } from "@kvaos/engine/ui";

export const schema = z.object({
  label: z.string().default("100%"),
  sublabel: z.string().optional(),
  accent: z.string().default("${safeAccent}"),
});

export default function CustomRingBadge(props: z.infer<typeof schema>) {
  const { label, sublabel, accent } = schema.parse(props);
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const pct = interpolate(t, [0, 1.2], [0, 0.86], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const r = 42;
  const circ = 2 * Math.PI * r;
  const dash = circ * pct;
  return (
    <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", position: "relative" }}>
      <svg viewBox="0 0 100 100" style={{ width: "100%", height: "100%" }}>
        <circle cx="50" cy="50" r={r} fill="rgba(10,14,34,0.72)" stroke="rgba(255,255,255,0.2)" strokeWidth="8" />
        <circle cx="50" cy="50" r={r} fill="none" stroke={accent} strokeWidth="8" strokeLinecap="round" strokeDasharray={\`\${dash} \${circ}\`} transform="rotate(-90 50 50)" />
      </svg>
      <div style={{ position: "absolute", display: "flex", flexDirection: "column", alignItems: "center" }}>
        <KhmerText as="div" text={label} style={{ color: "#FFFFFF", fontSize: 28, fontWeight: 800 }} />
        {sublabel ? <KhmerText as="div" text={sublabel} style={{ color: accent, fontSize: 16, fontWeight: 600 }} /> : null}
      </div>
    </div>
  );
}
`,
    };
  }

  if (/ribbon|banner|បដា|sale|promotion/i.test(s)) {
    const name = "CustomRibbonBanner";
    return {
      name,
      componentPath: `layers/${name}.tsx`,
      kind: "ribbon",
      descriptionKm: "បដា Ribbon មានចលនារអិលចូល",
      descriptionEn: "Animated ribbon banner",
      code: `import React from "react";
import { z } from "zod";
import { useCurrentFrame, useVideoConfig, spring } from "remotion";
import { KhmerText } from "@kvaos/engine/ui";

export const schema = z.object({
  label: z.string().default("ពិសេស"),
  sublabel: z.string().optional(),
  accent: z.string().default("${safeAccent}"),
});

export default function CustomRibbonBanner(props: z.infer<typeof schema>) {
  const { label, sublabel, accent } = schema.parse(props);
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const p = spring({ frame, fps, config: { damping: 14, stiffness: 120 } });
  return (
    <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "flex-end", opacity: Math.min(1, p * 1.2), transform: \`translateX(\${(1 - p) * 50}px)\` }}>
      <div style={{ background: accent, borderRadius: 14, padding: "10px 22px", boxShadow: "0 10px 28px rgba(0,0,0,0.4)", border: "2px solid rgba(255,255,255,0.4)" }}>
        <KhmerText as="div" text={label} style={{ color: "#0B1020", fontSize: 28, fontWeight: 800, textAlign: "center" }} />
        {sublabel ? <KhmerText as="div" text={sublabel} style={{ color: "#1E1B4B", fontSize: 16, fontWeight: 600, textAlign: "center" }} /> : null}
      </div>
    </div>
  );
}
`,
    };
  }

  if (/\bframe\b|border|neon|ស៊ុម|ភ្លើង/i.test(s)) {
    const name = "CustomNeonFrame";
    return {
      name,
      componentPath: `layers/${name}.tsx`,
      kind: "frame",
      descriptionKm: "ស៊ុម Neon ភ្លឺជុំវិញ",
      descriptionEn: "Animated neon glow border frame",
      code: `import React from "react";
import { z } from "zod";
import { useCurrentFrame, useVideoConfig } from "remotion";
import { KhmerText } from "@kvaos/engine/ui";

export const schema = z.object({
  label: z.string().optional(),
  sublabel: z.string().optional(),
  accent: z.string().default("${safeAccent}"),
});

export default function CustomNeonFrame(props: z.infer<typeof schema>) {
  const { label, accent } = schema.parse(props);
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const t = frame / fps;
  const glow = 10 + 6 * Math.sin(t * 3.5);
  return (
    <div style={{ width: "100%", height: "100%", border: \`3px solid \${accent}\`, borderRadius: 20, boxSizing: "border-box", boxShadow: \`0 0 \${glow}px \${accent}\`, display: "flex", alignItems: "flex-start", justifyContent: "flex-end", padding: 14 }}>
      {label ? <KhmerText as="div" text={label} style={{ color: accent, fontSize: 22, fontWeight: 800 }} /> : null}
    </div>
  );
}
`,
    };
  }

  const name = "CustomCornerBadge";
  return {
    name,
    componentPath: `layers/${name}.tsx`,
    kind: "badge",
    descriptionKm: "ស្លាក Badge/Sticker គូរថ្មីមានចលនាលោត",
    descriptionEn: "Animated spring corner badge",
    code: `import React from "react";
import { z } from "zod";
import { useCurrentFrame, useVideoConfig, spring } from "remotion";
import { KhmerText } from "@kvaos/engine/ui";

export const schema = z.object({
  label: z.string().default("NEW"),
  sublabel: z.string().optional(),
  accent: z.string().default("${safeAccent}"),
});

export default function CustomCornerBadge(props: z.infer<typeof schema>) {
  const { label, sublabel, accent } = schema.parse(props);
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const p = spring({ frame, fps, config: { damping: 11, stiffness: 150 } });
  const pulse = 1 + 0.03 * Math.sin((frame / fps) * 4);
  return (
    <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", transform: \`scale(\${p * pulse})\`, opacity: Math.min(1, p * 1.3) }}>
      <div style={{ background: "rgba(10,14,34,0.84)", border: \`3px solid \${accent}\`, borderRadius: 999, padding: "12px 26px", boxShadow: "0 12px 32px rgba(0,0,0,0.45)", textAlign: "center" }}>
        <KhmerText as="div" text={label} style={{ color: accent, fontSize: 30, fontWeight: 800 }} />
        {sublabel ? <KhmerText as="div" text={sublabel} style={{ color: "#FFFFFF", fontSize: 16, fontWeight: 600 }} /> : null}
      </div>
    </div>
  );
}
`,
  };
};
