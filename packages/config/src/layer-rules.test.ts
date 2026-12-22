import { describe, expect, it } from "vitest";
import { lintLayerSource } from "./layer-rules";

const good = `
import { z } from "zod";
import { useCurrentFrame, useVideoConfig, interpolate, random } from "remotion";
export const schema = z.object({ text: z.string() });
export default function Good({ text }: z.infer<typeof schema>) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const o = interpolate(frame / fps, [0, 1], [0, 1], { extrapolateRight: "clamp" });
  const jitter = random("seed-1") * 4;
  return <div style={{ opacity: o, transform: \`translateY(\${jitter}px)\` }}>{text}</div>;
}`;

describe("Layer Code Rules lint", () => {
  it("accepts a deterministic layer", async () => {
    expect(await lintLayerSource(good)).toEqual([]);
  }, 30000);

  const bad: Array<[string, string]> = [
    ["Math.random", "export default () => <div>{Math.random()}</div>;"],
    ["Date.now", "export default () => <div>{Date.now()}</div>;"],
    ["new Date", "export default () => <div>{String(new Date())}</div>;"],
    ["fetch", "fetch('https://x.y'); export default () => null;"],
    ["setTimeout", "setTimeout(() => {}, 1); export default () => null;"],
    ["CSS animation", "export default () => <div style={{ animation: 'spin 1s' }} />;"],
    ["CSS transition", "export default () => <div style={{ transition: 'all 1s' }} />;"],
    ["eval", "eval('1'); export default () => null;"],
    ["new Function", "const f = new Function('return 1'); export default () => null;"],
    ["bad import", "import fs from 'node:fs'; export default () => null;"],
    ["dynamic import", "export default () => { import('x'); return null; };"],
  ];
  for (const [name, src] of bad) {
    it(`rejects ${name}`, async () => {
      const issues = await lintLayerSource(src);
      expect(issues.length).toBeGreaterThan(0);
      expect(issues[0]!.message).toContain("Layer Code Rules");
    }, 30000);
  }
});
