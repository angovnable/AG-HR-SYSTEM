import { describe, expect, it } from "vitest";
import { countWorkingDaysInRange } from "./working-days";

const MON_TO_SAT = [1, 2, 3, 4, 5, 6];

describe("countWorkingDaysInRange", () => {
  it("counts a single working day as 1", () => {
    // 2026-01-05 is a Monday
    expect(countWorkingDaysInRange("2026-01-05", "2026-01-05", MON_TO_SAT)).toBe(1);
  });

  it("excludes a single Sunday", () => {
    // 2026-01-04 is a Sunday
    expect(countWorkingDaysInRange("2026-01-04", "2026-01-04", MON_TO_SAT)).toBe(0);
  });

  it("counts a full Mon-Sun week as 6 for a 6-day work week", () => {
    expect(countWorkingDaysInRange("2026-01-05", "2026-01-11", MON_TO_SAT)).toBe(6);
  });

  it("counts a full Mon-Sun week as 5 for a 5-day work week", () => {
    expect(countWorkingDaysInRange("2026-01-05", "2026-01-11", [1, 2, 3, 4, 5])).toBe(5);
  });

  it("returns 0 for an inverted range", () => {
    expect(countWorkingDaysInRange("2026-01-10", "2026-01-05", MON_TO_SAT)).toBe(0);
  });

  it("handles a range spanning a month boundary", () => {
    // Jan 30 2026 (Fri) through Feb 2 2026 (Mon): Fri, Sat, Mon are
    // working days under Mon-Sat; Sun (Feb 1) is not.
    expect(countWorkingDaysInRange("2026-01-30", "2026-02-02", MON_TO_SAT)).toBe(3);
  });
});
