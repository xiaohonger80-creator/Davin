/**
 * Golden-frame tests (slow: they render real frames with headless Chrome).
 *  1. Same timing at any fps: frames at identical times look the same at 30 and 60 fps.
 *  2. Khmer text: the title frame matches the stored reference image.
 *  3. A code layer written to disk is compiled, checked and rendered.
 * Run: npm run test:golden
 */
import { describe, expect, it, beforeAll } from "vitest";
import { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { PNG } from "pngjs";
import { makeDemoComposition, type CompositionDoc } from "@kvaos/shared";
import { renderStills } from "./render";
import { makeDemoMedia } from "../../../scripts/make-demo-media";

const storageDir = resolve(process.env.KVAOS_STORAGE_DIR ?? "storage");
const outDir = join(storageDir, "test-stills");
const goldenDir = resolve("apps/worker/golden");

/** Mean absolute difference per channel (0..255) between two PNGs of equal size. */
const diff = (a: string, b: string): number => {
  const A = PNG.sync.read(readFileSync(a));
  const B = PNG.sync.read(readFileSync(b));
  if (A.width !== B.width || A.height !== B.height) return 255;
  let sum = 0;
  for (let i = 0; i < A.data.length; i += 4) {
    sum += Math.abs(A.data[i]! - B.data[i]!) + Math.abs(A.data[i + 1]! - B.data[i + 1]!) + Math.abs(A.data[i + 2]! - B.data[i + 2]!);
  }
  return sum / ((A.data.length / 4) * 3);
};

beforeAll(() => {
  makeDemoMedia();
  mkdirSync(goldenDir, { recursive: true });
});

// The video layer is left out: decoded video frames can differ by one source frame between fps.
const stillDoc = (fps: number): CompositionDoc => {
  const d = makeDemoComposition({ fps, id: "golden" });
  d.tracks = d.tracks.filter((t) => t.id !== "media");
  return d;
};

describe("golden frames", () => {
  it("animation timing is identical at 30 fps and 60 fps", async () => {
    const times = [0.5, 2.3, 2.6, 6.0];
    const a = await renderStills({ doc: stillDoc(30), storageDir, outDir, timesSec: times, scale: 0.25 });
    const b = await renderStills({ doc: stillDoc(60), storageDir, outDir, timesSec: times, scale: 0.25 });
    for (let i = 0; i < times.length; i++) {
      const d = diff(a[i]!, b[i]!);
      expect(d, `t=${times[i]}s differs by ${d.toFixed(2)}`).toBeLessThan(1.0);
    }
  }, 300_000);

  it("Khmer title matches the reference image", async () => {
    const [file] = await renderStills({ doc: stillDoc(30), storageDir, outDir, timesSec: [3], scale: 0.5 });
    const ref = join(goldenDir, "khmer_title_3s.png");
    if (!existsSync(ref)) {
      copyFileSync(file!, ref);
      console.warn(`Created golden reference ${ref}. Review it by eye, then commit it.`);
    }
    expect(diff(file!, ref)).toBeLessThan(1.5);
  }, 300_000);

  it("compiles and renders a code layer from the project folder", async () => {
    const projectDir = join(storageDir, "test-project");
    mkdirSync(join(projectDir, "layers"), { recursive: true });
    writeFileSync(
      join(projectDir, "layers", "L10_badge.tsx"),
      `import { z } from "zod";
import { useCurrentFrame, useVideoConfig, interpolate } from "remotion";
import { KhmerText } from "@kvaos/engine/ui";
export const schema = z.object({ text: z.string(), color: z.string().default("#F5B544") });
export default function Badge({ text, color }: z.infer<typeof schema>) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const s = interpolate(frame / fps, [0, 0.4], [0.6, 1], { extrapolateRight: "clamp" });
  return <div style={{ transform: \`scale(\${s})\`, border: \`4px solid \${color}\`, borderRadius: 999, padding: "8px 28px", display: "inline-block" }}>
    <KhmerText text={text} style={{ color, fontSize: 48, fontWeight: 700 }} />
  </div>;
}`,
    );
    const doc = stillDoc(30);
    doc.tracks[1]!.layers.push({
      id: "L10_badge",
      name: "Badge",
      type: "code",
      component: "layers/L10_badge.tsx",
      startSec: 1,
      durationSec: 5,
      box: { x: 1300, y: 420, width: 420, height: 140 },
      props: { text: "ជំហានទី ៤" },
    });
    const [file] = await renderStills({ doc, storageDir, outDir, projectDir, timesSec: [3], scale: 0.5 });
    const plain = (await renderStills({ doc: stillDoc(30), storageDir, outDir: join(outDir, "plain"), timesSec: [3], scale: 0.5 }))[0]!;
    expect(diff(file!, plain)).toBeGreaterThan(0.05); // the badge is visible
  }, 300_000);

  it("refuses a code layer that breaks the Layer Code Rules", async () => {
    const projectDir = join(storageDir, "test-project-bad");
    mkdirSync(join(projectDir, "layers"), { recursive: true });
    writeFileSync(join(projectDir, "layers", "bad.tsx"), "export default () => <div>{Math.random()}</div>;");
    const doc = stillDoc(30);
    doc.tracks[1]!.layers.push({ id: "bad", name: "", type: "code", component: "layers/bad.tsx", startSec: 0, durationSec: 1 });
    await expect(renderStills({ doc, storageDir, outDir, projectDir, timesSec: [0.5] })).rejects.toThrow(/Layer Code Rules/);
  }, 120_000);
});
