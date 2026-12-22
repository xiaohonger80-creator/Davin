import { describe, expect, it } from "vitest";
import { applyOps, colourFields, CSS_COLOR, makeDemoComposition, fromHexAlpha, toHexAlpha } from "./index";

describe("colours", () => {
  it("lists the pickable colours per layer type, captions included", () => {
    expect(colourFields({ type: "caption" }).map((f) => f.key)).toEqual(["color", "background"]);
    expect(colourFields({ type: "gradient" })[0]).toMatchObject({ key: "colors", kind: "colors" });
    expect(colourFields({ type: "code", component: "builtin:GlassCard" }).map((f) => f.key)).toEqual(["fill", "accent", "textColor"]);
    expect(colourFields({ type: "audio" as never })).toEqual([]);
  });

  it("round-trips hex, rgba and transparent through hex + alpha", () => {
    expect(toHexAlpha("#fff")).toEqual({ hex: "#ffffff", alpha: 1 });
    expect(toHexAlpha("rgba(10,12,30,0.85)")).toEqual({ hex: "#0a0c1e", alpha: 0.85 });
    expect(toHexAlpha("rgb(255 0 0 / 50%)")).toEqual({ hex: "#ff0000", alpha: 0.5 });
    expect(toHexAlpha("transparent")).toEqual({ hex: "#000000", alpha: 0 });
    expect(toHexAlpha("red")).toBeNull();
    expect(fromHexAlpha("#0a0c1e", 0.85)).toBe("#0A0C1ED9");
    expect(fromHexAlpha("#ff0000", 1)).toBe("#FF0000");
    expect(fromHexAlpha("#ff0000", 0)).toBe("transparent");
  });

  it("accepts colours only, never other CSS", () => {
    for (const ok of ["#7C5CFF", "#7c5cff80", "rgba(1,2,3,0.5)", "hsl(200 50% 40%)", "transparent", "white"]) expect(CSS_COLOR.test(ok), ok).toBe(true);
    for (const bad of ["url(x)", "red; background: url(evil)", "#12", "rgba(1,2,3);x", "expression(alert(1))"]) expect(CSS_COLOR.test(bad), bad).toBe(false);
  });

  it("a null prop resets a colour to the engine default", () => {
    const d = makeDemoComposition();
    const layer = d.tracks.flatMap((t) => t.layers)[0]!;
    const a = applyOps(d, [{ op: "update", id: layer.id, patch: { props: { color: "#FF0000" } } }]).doc;
    const b = applyOps(a, [{ op: "update", id: layer.id, patch: { props: { color: null } } }]).doc;
    const after = b.tracks.flatMap((t) => t.layers).find((l) => l.id === layer.id)!;
    expect(after.props && "color" in after.props).toBe(false);
  });

  it("set_background changes the video background and is one undoable op", () => {
    const { doc, diff } = applyOps(makeDemoComposition(), [{ op: "set_background", color: "#032EA1" }]);
    expect(doc.background).toBe("#032EA1");
    expect(diff.summary).toContain("Background");
    expect(() => applyOps(makeDemoComposition(), [{ op: "set_background", color: "url(evil)" } as never])).toThrow();
  });
});
