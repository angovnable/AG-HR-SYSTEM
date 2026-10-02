import { describe, expect, it } from "vitest";
import { checkBrandColor, contrastRatio, DEFAULT_BRAND_COLOR, normalizeHex, resolveBrandColor } from "./color";

describe("normalizeHex", () => {
  it("accepts with or without #, any case, surrounding space", () => {
    expect(normalizeHex("1f4e5f")).toBe("#1F4E5F");
    expect(normalizeHex(" #1f4e5f ")).toBe("#1F4E5F");
  });
  it("rejects bad input", () => {
    for (const bad of ["", null, undefined, "#fff", "#12345", "#GGGGGG", "red"]) expect(normalizeHex(bad)).toBeNull();
  });
});

describe("resolveBrandColor", () => {
  it("falls back to the default palette value", () => {
    expect(resolveBrandColor(null)).toBe(DEFAULT_BRAND_COLOR);
    expect(resolveBrandColor("nope")).toBe(DEFAULT_BRAND_COLOR);
    expect(resolveBrandColor("#aa0000")).toBe("#AA0000");
  });
});

describe("contrastRatio", () => {
  it("matches the WCAG extremes", () => {
    expect(contrastRatio("#000000", "#FFFFFF")).toBeCloseTo(21, 5);
    expect(contrastRatio("#FFFFFF", "#FFFFFF")).toBeCloseTo(1, 5);
  });
  it("is symmetric", () => {
    expect(contrastRatio("#1F4E5F", "#FFFFFF")).toBeCloseTo(contrastRatio("#FFFFFF", "#1F4E5F"), 10);
  });
});

describe("checkBrandColor", () => {
  it("accepts the default and other dark colours", () => {
    expect(checkBrandColor(DEFAULT_BRAND_COLOR).ok).toBe(true);
    expect(checkBrandColor("#7B1E3A").ok).toBe(true);
  });
  it("rejects colours too light for white text", () => {
    const r = checkBrandColor("#FFEB3B");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/too light/);
  });
  it("rejects malformed input", () => {
    expect(checkBrandColor("blue").ok).toBe(false);
  });
});
