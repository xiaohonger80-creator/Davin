import { describe, expect, it } from "vitest";
import { loadRecipes } from "@kvaos/adapters";
import {
  buildRecipeTemplate,
  matchRecipeTemplate,
  RECIPE_TEMPLATE_IDS,
  RECIPE_TEMPLATES,
  validateComposition,
} from "./index";

describe("14 ready-made full-layer recipe templates", () => {
  it("has a template for every single YAML recipe in Davin", () => {
    const recipeIds = Array.from(loadRecipes().keys()).sort();
    expect([...RECIPE_TEMPLATE_IDS].sort()).toEqual(recipeIds);
    expect(RECIPE_TEMPLATES).toHaveLength(recipeIds.length);
  });

  it("builds valid Layer compositions for every template across 9:16, 16:9, 1:1 and 30-min durations", () => {
    for (const tpl of RECIPE_TEMPLATES) {
      for (const aspect of ["9:16", "16:9", "1:1"] as const) {
        const res = buildRecipeTemplate(tpl.id, {
          id: `t_${tpl.id}_${aspect.replace(":", "x")}`,
          title: `តេស្ត ${tpl.title.km}`,
          aspect,
          durationSec: aspect === "16:9" ? 1800 : 20,
          mediaAssets: [{ path: "uploads/demo.png", kind: "image" }],
          audioAsset: { path: "uploads/bgm.mp3", durationSec: 60 },
          customLayerComponent: "layers/CustomCornerBadge.tsx",
        });
        const v = validateComposition(res.doc);
        expect(v.ok, `${tpl.id} ${aspect}: ${v.ok ? "" : v.errors.join("; ")}`).toBe(true);
        const allComponents = res.doc.tracks.flatMap((t) => t.layers.map((l) => l.component)).filter(Boolean);
        expect(allComponents).toContain("layers/CustomCornerBadge.tsx");
        expect(allComponents.some((c) => c?.startsWith("builtin:"))).toBe(true);
        expect(res.mediaUsed).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it("matches Khmer and English prompts to the right recipe template", () => {
    expect(matchRecipeTemplate("ធ្វើរឿងនិទានខ្មែរ 2D").id).toBe("khmer_story_2d");
    expect(matchRecipeTemplate("Make a music video MV for my song").id).toBe("music_video");
    expect(matchRecipeTemplate("ពាណិជ្ជកម្មផលិតផល បញ្ចុះតម្លៃ").id).toBe("ugc_product_ad");
    expect(matchRecipeTemplate("កាត់ podcast ជាឃ្លីបខ្លី").id).toBe("podcast_to_clips");
    expect(matchRecipeTemplate("Translate and dub this video KM EN").id).toBe("video_translation");
    expect(matchRecipeTemplate("Wedding multicam event highlight").id).toBe("multicam_event");
  });
});
