import { describe, expect, it } from "vitest";
import { MESSAGES } from "./i18n";

describe("i18n", () => {
  it("has every key in Khmer and English, with no empty strings", () => {
    const km = Object.keys(MESSAGES.km).sort();
    const en = Object.keys(MESSAGES.en).sort();
    expect(en).toEqual(km);
    for (const lang of ["km", "en"] as const)
      for (const [k, v] of Object.entries(MESSAGES[lang])) expect(v.trim(), `${lang}.${k}`).not.toBe("");
  });
});
