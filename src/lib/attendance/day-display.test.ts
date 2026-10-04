import { describe, expect, it } from "vitest";
import { countableDays, isNonDeductibleDay, lateDetail, nonDeductibleLabel } from "./day-display";

describe("day display", () => {
  it("never shows a late warning on a holiday", () => {
    // Even a legacy row that still says 'late' must not display as late once flagged.
    expect(lateDetail({ status: "late", minutes_late: 40, non_deductible_reason: "public_holiday" })).toBe("Public holiday");
  });
  it("shows minutes late on an ordinary late day only", () => {
    expect(lateDetail({ status: "late", minutes_late: 12, non_deductible_reason: null })).toBe("12 min late");
    expect(lateDetail({ status: "on_time", minutes_late: 0, non_deductible_reason: null })).toBeNull();
  });
  it("excludes non-deductible days from summaries", () => {
    const rows = [
      { status: "on_time", non_deductible_reason: null },
      { status: "on_time", non_deductible_reason: "public_holiday" },
      { status: "late", non_deductible_reason: undefined },
    ];
    expect(countableDays(rows)).toHaveLength(2);
    expect(isNonDeductibleDay(rows[1])).toBe(true);
  });
  it("labels the known and future reasons", () => {
    expect(nonDeductibleLabel("public_holiday")).toBe("Public holiday");
    expect(nonDeductibleLabel("closure_day")).toBe("Company closure");
    expect(nonDeductibleLabel("something_new")).toBe("Non-working day");
    expect(nonDeductibleLabel(null)).toBeNull();
  });
});
