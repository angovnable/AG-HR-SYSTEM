import { describe, expect, it } from "vitest";
import { contrastRatio } from "./color";
import { checkTheme, darken, DEFAULT_THEME, readableOn, resolveTheme, themeCss, themeVariables } from "./theme";

describe("default theme", () => {
  it("keeps the approved teal as the primary colour", () => {
    expect(DEFAULT_THEME.primary).toBe("#1F4E5F");
  });

  it("passes its own readability rules", () => {
    const result = checkTheme(DEFAULT_THEME);
    expect(result.errors).toEqual({});
    expect(result.ok).toBe(true);
  });
});

describe("resolveTheme", () => {
  it("falls back to the default for each missing or malformed colour independently", () => {
    expect(resolveTheme({ primary: "#112233", secondary: null, accent: "nonsense" })).toEqual({
      primary: "#112233",
      secondary: DEFAULT_THEME.secondary,
      accent: DEFAULT_THEME.accent,
    });
  });

  it("normalises case and a missing #", () => {
    expect(resolveTheme({ primary: "112233", secondary: "#aabbcc", accent: "#00ff00" })).toEqual({
      primary: "#112233",
      secondary: "#AABBCC",
      accent: "#00FF00",
    });
  });
});

describe("readableOn", () => {
  it("picks white on dark colours and near-black on light ones", () => {
    expect(readableOn("#1F4E5F")).toBe("#FFFFFF");
    expect(readableOn("#E3EEF1")).toBe("#1A1F2B");
    expect(readableOn("#FFD54F")).toBe("#1A1F2B");
  });

  it("always yields at least 4.5:1 for the default colours", () => {
    for (const hex of Object.values(DEFAULT_THEME)) {
      expect(contrastRatio(hex, readableOn(hex))).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("darken", () => {
  it("moves towards black and clamps", () => {
    expect(darken("#FFFFFF", 0.5)).toBe("#808080");
    expect(darken("#000000", 0.5)).toBe("#000000");
    expect(darken("#1F4E5F", 0)).toBe("#1F4E5F");
  });
});

describe("themeCss", () => {
  it("emits all nine variables as one :root rule", () => {
    const css = themeCss(DEFAULT_THEME);
    expect(css.startsWith(":root{")).toBe(true);
    expect(css.endsWith("}")).toBe(true);
    expect(Object.keys(themeVariables(DEFAULT_THEME))).toHaveLength(9);
    expect(css).toContain("--color-primary:#1F4E5F");
    expect(css).toContain("--color-accent-foreground:");
  });

  it("only ever contains hex colours as values", () => {
    const css = themeCss(resolveTheme({ primary: "red; } body{display:none", secondary: "<script>", accent: "" }));
    expect(css).not.toMatch(/[<>]/);
    expect(css).not.toContain("body{");
    expect(css).toContain(DEFAULT_THEME.primary);
  });
});

describe("checkTheme", () => {
  it("accepts empty values (use the default)", () => {
    expect(checkTheme({ primary: "", secondary: "", accent: "" }).ok).toBe(true);
  });

  it("rejects malformed colours", () => {
    const r = checkTheme({ primary: "teal", secondary: "#12", accent: "" });
    expect(r.ok).toBe(false);
    expect(r.errors.primary).toBeDefined();
    expect(r.errors.secondary).toBeDefined();
    expect(r.errors.accent).toBeUndefined();
  });

  it("rejects a primary too light for white text", () => {
    expect(checkTheme({ primary: "#FFD54F", secondary: "", accent: "" }).errors.primary).toMatch(/darker/);
  });

  it("rejects an accent too light to read as a link on white", () => {
    expect(checkTheme({ primary: "", secondary: "", accent: "#7FB5C4" }).errors.accent).toMatch(/darker/);
  });

  it("allows a light secondary but not one that blends into white", () => {
    expect(checkTheme({ primary: "", secondary: "#FFE9B8", accent: "" }).ok).toBe(true);
    expect(checkTheme({ primary: "", secondary: "#FDFDFD", accent: "" }).errors.secondary).toMatch(/white/);
  });

  it("rejects a mid-tone secondary where neither text colour is readable", () => {
    expect(checkTheme({ primary: "", secondary: "#777777", accent: "" }).errors.secondary).toMatch(/hard to read/);
  });
});
