import { describe, expect, it } from "vitest";
import { isPayEvent } from "./pay-events";

describe("isPayEvent", () => {
  it("is true for pay-affecting notification types", () => {
    for (const t of ["deduction_applied", "deduction_reversed", "bonus_awarded", "bonus_reversed", "overtime_approved", "overtime_reversed", "pay_summary"]) {
      expect(isPayEvent(t)).toBe(true);
    }
  });
  it("is false for everything else", () => {
    for (const t of ["new_message", "leave_reviewed", "pay_period_blocked", "day_close_summary", "overtime_pending", "overtime_rejected", ""]) {
      expect(isPayEvent(t)).toBe(false);
    }
  });
});
