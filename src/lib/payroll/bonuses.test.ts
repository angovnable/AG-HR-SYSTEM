import { describe, expect, it } from "vitest";
import { buildAwards, netPay, parseAmount, totalCost } from "./bonuses";

describe("parseAmount", () => {
  it("accepts commas and rounds to cents", () => {
    expect(parseAmount("1,500.505")).toBe(1500.51);
  });
  it("rejects blank, zero, negative and junk", () => {
    for (const bad of ["", "  ", "0", "-5", "abc", "NaN"]) expect(parseAmount(bad)).toBeNull();
  });
});

describe("buildAwards", () => {
  it("same amount for everyone", () => {
    const r = buildAwards(["a", "b"], "same", "1000", {});
    expect(r).toEqual({ ok: true, awards: [{ employeeId: "a", amount: 1000 }, { employeeId: "b", amount: 1000 }] });
  });
  it("per-person amounts, and refuses if any is missing", () => {
    expect(buildAwards(["a", "b"], "each", "", { a: "10", b: "20.5" })).toEqual({
      ok: true,
      awards: [{ employeeId: "a", amount: 10 }, { employeeId: "b", amount: 20.5 }],
    });
    expect(buildAwards(["a", "b"], "each", "", { a: "10" }).ok).toBe(false);
  });
  it("refuses an empty selection", () => {
    expect(buildAwards([], "same", "10", {}).ok).toBe(false);
  });
});

describe("money maths", () => {
  it("totalCost has no float drift", () => {
    expect(totalCost([{ employeeId: "a", amount: 0.1 }, { employeeId: "b", amount: 0.2 }])).toBe(0.3);
  });
  it("net = base + bonuses - deductions", () => {
    expect(netPay(50000, 800, 100)).toBe(50700);
    expect(netPay(30000, 0.1 + 0.2, 0)).toBe(30000.3);
  });
  it("net = base + bonuses + overtime - deductions (Phase 30); overtime is optional", () => {
    expect(netPay(26000, 0, 0, 750)).toBe(26750);
    expect(netPay(26000, 500, 100, 1417)).toBe(27817);
    expect(netPay(26000, 0.1, 0, 0.2)).toBe(26000.3);
  });
});

describe("netPay with night shifts (Phase 31)", () => {
  it("net = base + bonuses + overtime + night shifts − deductions", () => {
    expect(netPay(26000, 500, 100, 1417, 3000)).toBe(30817);
    expect(netPay(26000, 0, 0, 0, 2000)).toBe(28000);
  });
  it("sums in cents and stays backward compatible", () => {
    expect(netPay(26000, 0, 0, 0, 0.1 + 0.2)).toBe(26000.3);
    expect(netPay(26000, 500, 100, 1417)).toBe(27817);
  });
});
