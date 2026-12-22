import { describe, expect, it } from "vitest";
import { validatePlan } from "@kvaos/shared";
import { loadRegistry } from "./registry";
import { classifyPrompt, getRecipe, loadRecipes, missingInputs, planFromRecipes, qcRulesFor } from "./recipes";

const models = loadRegistry();

describe("recipes", () => {
  it("loads all 14 recipes from YAML", () => {
    const ids = [...loadRecipes(true).keys()].sort();
    expect(ids).toEqual(
      [
        "app_promo", "avatar_presenter", "cinematic_short_film", "custom", "khmer_story_2d", "motion_graphics_explainer", "multicam_event",
        "music_video", "photo_to_cinematic", "podcast_to_clips", "talking_head_cleanup", "ugc_product_ad", "video_translation", "viral_remake",
      ].sort(),
    );
  });

  it.each([
    ["ធ្វើវីដេអូផ្សាយពាណិជ្ជកម្ម TikTok 30 វិនាទីសម្រាប់ជីកំប៉ុស", "ugc_product_ad"],
    ["Make a 30-second TikTok ad for my serum", "ugc_product_ad"],
    ["បកប្រែវីដេអូនេះជាភាសាខ្មែរ", "video_translation"],
    ["dub this English video into Khmer", "video_translation"],
    ["turn my podcast into shorts", "podcast_to_clips"],
    ["make a music video for this song", "music_video"],
    ["រឿងនិទានកុមារអំពីទន្សាយ", "khmer_story_2d"],
    ["animate this photo with a crash zoom", "photo_to_cinematic"],
    ["remake this viral video with my product", "viral_remake"],
    ["explain how compost works", "motion_graphics_explainer"],
  ])("classifies %s → %s", (prompt, id) => {
    expect(classifyPrompt(prompt)[0]!.id).toBe(id);
  });

  it("falls back to custom and does not match 'ad' inside other words", () => {
    expect(classifyPrompt("adjust the brightness")[0]!.id).toBe("custom");
  });

  it("asks for missing required inputs in Khmer (at most 3)", () => {
    const q = missingInputs(getRecipe("viral_remake")!, {});
    expect(q.map((x) => x.id)).toEqual(["reference", "subject"]);
    expect(q[0]!.question).toMatch(/វីដេអូ/);
    expect(missingInputs(getRecipe("viral_remake")!, { reference: "asset:a.mp4", subject: "asset:p.jpg" })).toEqual([]);
  });

  it("builds a valid UGC ad plan with routed models and a credit estimate", () => {
    const { plan, estimates, qc } = planFromRecipes(["ugc_product_ad"], { variants: 3 }, models);
    expect(validatePlan(plan).ok).toBe(true);
    expect(plan.deliverables).toHaveLength(3);
    expect(plan.totalEstimateCredits).toBe(estimates.reduce((s, e) => s + e.credits, 0));
    expect(plan.totalEstimateCredits).toBeGreaterThan(0);
    expect(plan.totalEstimateCredits).toBeLessThanOrEqual(500); // §19: a 3-variant 30 s ad fits in 500 credits
    const broll = estimates.find((e) => e.nodeId === "broll")!;
    expect(broll.count).toBe(6); // 30 s / 4 s = 8 shots, minus 2 presenter shots
    expect(broll.model).toBeTruthy();
    expect(estimates.find((e) => e.nodeId === "lipsync")!.model).toBe("latentsync");
    expect(estimates.find((e) => e.nodeId === "music")!.kind).toBe("music");
    expect(plan.nodes.find((n) => n.id === "hooks")!.task).toContain("3 hook variants");
    expect(qc).toContain("hook_3s");
  });

  it("every recipe produces a valid plan whose generation nodes all find a model", () => {
    for (const id of loadRecipes().keys()) {
      const { plan, estimates } = planFromRecipes([id], {}, models);
      expect(validatePlan(plan).ok, id).toBe(true);
      const missing = estimates.filter((e) => e.kind && !e.model);
      expect(missing, `${id}: ${missing.map((m) => m.note).join("; ")}`).toEqual([]);
    }
  });

  it("composes recipes under one timeline with one final edit and one QC", () => {
    const { plan } = planFromRecipes(["motion_graphics_explainer", "photo_to_cinematic"], { durationSec: 60 }, models);
    expect(plan.recipe).toEqual(["motion_graphics_explainer", "photo_to_cinematic"]);
    expect(plan.nodes.filter((n) => n.agent === "qc_reviewer")).toHaveLength(1);
    expect(plan.nodes.some((n) => n.id === "motion_graphics_explainer.script")).toBe(true);
    const final = plan.nodes.find((n) => n.id === "final_edit")!;
    expect(final.inputs).toEqual(["motion_graphics_explainer.edit", "photo_to_cinematic.place"]);
    expect(qcRulesFor(plan.recipe)).toEqual(expect.arrayContaining(["evidence", "flicker"]));
  });

  it("leaves optional nodes out unless asked", () => {
    expect(planFromRecipes(["talking_head_cleanup"], {}, models).plan.nodes.some((n) => n.id === "broll")).toBe(false);
    expect(planFromRecipes(["talking_head_cleanup"], { includeOptional: true }, models).plan.nodes.some((n) => n.id === "broll")).toBe(true);
  });
});
