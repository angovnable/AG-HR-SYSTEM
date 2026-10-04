import { describe, expect, it } from "vitest";
import { derivedPerMinuteRate, describeLatenessRule, validateLatenessSettings } from "./lateness-settings";

describe("validateLatenessSettings", () => {
  it("accepts the defaults and the boundaries", () => {
    expect(validateLatenessSettings({ blockMinutes: 30, blockAmountKes: 50 })).toBeNull();
    expect(validateLatenessSettings({ blockMinutes: 1, blockAmountKes: 0 })).toBeNull();
    expect(validateLatenessSettings({ blockMinutes: 480, blockAmountKes: 10_000 })).toBeNull();
    expect(validateLatenessSettings({ blockMinutes: 30, blockAmountKes: 52.5 })).toBeNull();
  });

  it("rejects block lengths outside 1-480 or not whole", () => {
    for (const blockMinutes of [0, -5, 481, 30.5, NaN]) {
      expect(validateLatenessSettings({ blockMinutes, blockAmountKes: 50 })).toMatch(/minutes/);
    }
  });

  it("rejects negative, absurd, non-numeric or 3-decimal amounts", () => {
    for (const blockAmountKes of [-1, 10_001, NaN, Infinity]) {
      expect(validateLatenessSettings({ blockMinutes: 30, blockAmountKes })).toMatch(/amount/i);
    }
    expect(validateLatenessSettings({ blockMinutes: 30, blockAmountKes: 50.123 })).toMatch(/decimal/);
  });
});

describe("derived rate", () => {
  it("is amount divided by block length", () => {
    expect(derivedPerMinuteRate(30, 50)).toBeCloseTo(1.6667, 3);
    expect(derivedPerMinuteRate(0, 50)).toBe(0);
  });
  it("describes the rule in words", () => {
    expect(describeLatenessRule(30, 50)).toContain("KES 50 for the first 30 minutes");
    expect(describeLatenessRule(30, 50)).toContain("KES 1.67 per minute");
  });
});
