import { describe, expect, it } from "vitest";
import { compileLayer } from "@kvaos/worker/compile";
import { validateComposition, wrapUntrusted } from "@kvaos/shared";
import { buildBuiltinComposition, builtinDavinModel } from "./builtin";
import { generateCustomLayer } from "./layer-gen";
import type { BetaMessageParam } from "./model";

const textOf = (res: { content: Array<{ type: string; text?: string }> }) =>
  res.content.filter((b) => b.type === "text").map((b) => b.text ?? "").join("\n");
const toolOf = (res: { content: Array<{ type: string; name?: string; input?: unknown }> }) =>
  res.content.find((b) => b.type === "tool_use") as { type: "tool_use"; id: string; name: string; input: Record<string, unknown> } | undefined;

describe("builtinDavinModel (local AI, templates, live custom layers)", () => {
  it("generates custom TSX layers that pass Layer Code Rules ESLint + esbuild compile", async () => {
    for (const prompt of ["draw a stat ring", "គូរ បដា ribbon ថ្មី", "draw neon frame", "គូរ badge ថ្មី"]) {
      const gen = generateCustomLayer(prompt, "#F59E0B");
      const compiled = await compileLayer(gen.code, `${gen.name}.tsx`);
      expect(compiled.ok, `${gen.name}: ${compiled.ok ? "" : compiled.issues.map((i) => i.message).join("; ")}`).toBe(true);
      expect(gen.code).toContain("export const schema");
    }
  });

  it("pulls matching ready-made templates and builds valid short & 30-min compositions", () => {
    const story = buildBuiltinComposition(
      {
        raw: "ធ្វើរឿងនិទានខ្មែរ 2D ៣០ វិនាទី ពណ៌មាស",
        prompt: "ធ្វើរឿងនិទានខ្មែរ 2D ៣០ វិនាទី ពណ៌មាស",
        targetMin: null,
        docs: [],
        mediaHints: [],
      },
      [],
    );
    expect(story.templateId).toBe("khmer_story_2d");
    expect(validateComposition(story.doc).ok).toBe(true);
    expect(story.doc.width).toBe(1080);
    expect(story.doc.height).toBe(1920);
    expect(story.doc.durationSec).toBe(30);

    const long30 = buildBuiltinComposition(
      {
        raw: "",
        prompt: "Create a complete explainer documentary with data\nA: 10, B: 25",
        targetMin: 30,
        docs: [
          {
            origin: "uploaded:script.md",
            text: "# ប្រវត្តិសាស្ត្រខ្មែរ\n\n## ជំពូក ១\nមាតិកាដំបូង។\n\n## ជំពូក ២\nមាតិកាទីពីរ។",
          },
        ],
        mediaHints: [
          { path: "uploads/clip.mp4", kind: "video", name: "clip.mp4", durationSec: 12 },
          { path: "uploads/missing.png", kind: "image", name: "missing.png" },
          { path: "uploads/music.mp3", kind: "audio", name: "music.mp3", durationSec: 60 },
        ],
      },
      [
        { path: "uploads/clip.mp4", kind: "video", meta: { durationSec: 12 } },
        { path: "uploads/music.mp3", kind: "audio", meta: { durationSec: 60 } },
      ],
      { customLayerComponent: "layers/CustomRingBadge.tsx" },
    );
    expect(long30.templateId).toBe("motion_graphics_explainer");
    expect(validateComposition(long30.doc).ok).toBe(true);
    expect(long30.doc.durationSec).toBe(1800);
    expect(long30.doc.audio.length).toBe(1);
    const allSrcs = long30.doc.tracks.flatMap((t) => t.layers.map((l) => l.src)).filter(Boolean);
    expect(allSrcs).toContain("asset:uploads/clip.mp4");
    expect(allSrcs).not.toContain("asset:uploads/missing.png");
    expect(long30.doc.tracks.flatMap((t) => t.layers.map((l) => l.component))).toContain("layers/CustomRingBadge.tsx");
  });

  it("pulls template, draws custom layer, pauses for approval, builds, renders, delivers, and handles follow-up draw/edit", async () => {
    const model = builtinDavinModel();
    const docWrapped = wrapUntrusted("uploaded:plan.md", "# មេរៀនទី ១\nការណែនាំអំពីកសិកម្ម។");
    const messages: BetaMessageParam[] = [
      { role: "user", content: `ធ្វើវីដេអូពន្យល់ ១០ នាទី 16:9 គូរ ring ថ្មី\n\n[Attached reference documents]\n${docWrapped}` },
    ];

    const t1 = await model.next({ system: "", tools: [], messages });
    expect(t1.model).toBe("davin-builtin");
    const c1 = toolOf(t1 as never)!;
    expect(c1.name).toBe("plan_video");
    messages.push({ role: "assistant", content: t1.content });
    messages.push({
      role: "user",
      content: [{ type: "tool_result", tool_use_id: c1.id, content: JSON.stringify({ ok: true, data: { planId: "pln_1", status: "waiting_for_user_approval" } }) }],
    });

    const tPause = await model.next({ system: "", tools: [], messages });
    expect(toolOf(tPause as never)).toBeUndefined();
    expect(textOf(tPause as never)).toContain("យល់ព្រម");
    messages.push({ role: "assistant", content: tPause.content });

    messages.push({ role: "user", content: "[App] The user approved plan pln_1. Continue with production." });
    const t2 = await model.next({ system: "", tools: [], messages });
    const c2 = toolOf(t2 as never)!;
    expect(c2.name).toBe("layer_list");
    messages.push({ role: "assistant", content: t2.content });
    messages.push({
      role: "user",
      content: [{ type: "tool_result", tool_use_id: c2.id, content: JSON.stringify({ ok: true, data: { layers: [], assets: [] } }) }],
    });

    const tDraw = await model.next({ system: "", tools: [], messages });
    const cDraw = toolOf(tDraw as never)!;
    expect(cDraw.name).toBe("layer_create");
    expect(cDraw.input.name).toBe("CustomRingBadge");
    messages.push({ role: "assistant", content: tDraw.content });
    messages.push({
      role: "user",
      content: [{ type: "tool_result", tool_use_id: cDraw.id, content: JSON.stringify({ ok: true, data: { component: "layers/CustomRingBadge.tsx" } }) }],
    });

    const t3 = await model.next({ system: "", tools: [], messages });
    const c3 = toolOf(t3 as never)!;
    expect(c3.name).toBe("composition_write");
    expect(validateComposition(c3.input.doc).ok).toBe(true);
    messages.push({ role: "assistant", content: t3.content });
    messages.push({
      role: "user",
      content: [{ type: "tool_result", tool_use_id: c3.id, content: JSON.stringify({ ok: true, data: { version: 2 } }) }],
    });

    const t4 = await model.next({ system: "", tools: [], messages });
    const c4 = toolOf(t4 as never)!;
    expect(c4.name).toBe("code_check");
    messages.push({ role: "assistant", content: t4.content });
    messages.push({
      role: "user",
      content: [{ type: "tool_result", tool_use_id: c4.id, content: JSON.stringify({ ok: true, data: { ok: true } }) }],
    });

    const t5 = await model.next({ system: "", tools: [], messages });
    const c5 = toolOf(t5 as never)!;
    expect(c5.name).toBe("render_final");
    expect(c5.input.tier).toBe("draft");
    messages.push({ role: "assistant", content: t5.content });
    messages.push({
      role: "user",
      content: [{ type: "tool_result", tool_use_id: c5.id, content: JSON.stringify({ ok: true, data: { renderId: "rnd_1" } }) }],
    });

    const t6 = await model.next({ system: "", tools: [], messages });
    const c6 = toolOf(t6 as never)!;
    expect(c6.name).toBe("deliver_package");
    messages.push({ role: "assistant", content: t6.content });
    messages.push({
      role: "user",
      content: [{ type: "tool_result", tool_use_id: c6.id, content: JSON.stringify({ ok: true, data: { deliveryId: "del_1" } }) }],
    });

    const tDone = await model.next({ system: "", tools: [], messages });
    expect(toolOf(tDone as never)).toBeUndefined();
    expect(textOf(tDone as never)).toContain("រួចរាល់");
    messages.push({ role: "assistant", content: tDone.content });

    // Follow-up draw a brand-new custom layer on the existing video
    messages.push({ role: "user", content: "គូរ បដា ribbon ថ្មី" });
    const tFD = await model.next({ system: "", tools: [], messages });
    const cFD = toolOf(tFD as never)!;
    expect(cFD.name).toBe("layer_create");
    expect(cFD.input.name).toBe("CustomRibbonBanner");
    messages.push({ role: "assistant", content: tFD.content });
    messages.push({
      role: "user",
      content: [{ type: "tool_result", tool_use_id: cFD.id, content: JSON.stringify({ ok: true, data: { component: "layers/CustomRibbonBanner.tsx" } }) }],
    });
    const tFInsert = await model.next({ system: "", tools: [], messages });
    expect(toolOf(tFInsert as never)?.name).toBe("timeline_edit");
  });
});
