import { describe, expect, it } from "vitest";
import { buildLateClockInMessage, formatKes } from "./lateness-message";
import { calculateLatenessDeduction, DEFAULT_LATENESS_RULE } from "./deductions";

const rule = DEFAULT_LATENESS_RULE; // 50 KES per 30 min

describe("formatKes", () => {
  it("prints whole shillings without decimals and cents with two", () => {
    expect(formatKes(75)).toBe("KES 75");
    expect(formatKes(1000)).toBe("KES 1,000");
    expect(formatKes(96.15)).toBe("KES 96.15");
  });
});

describe("buildLateClockInMessage", () => {
  it("reproduces the guide's example", () => {
    const m = buildLateClockInMessage({ rawMinutes: 45, rule, dailyWage: 1000 });
    expect(m?.text).toBe("You're 45 minutes late. KES 75 will be deducted.");
    expect(m?.convertedToAbsence).toBe(false);
  });

  it("uses the same amounts as the backend mirror for the whole table", () => {
    for (const [minutes, kes] of [[10, 50], [30, 50], [31, 52], [45, 75], [60, 100], [90, 150]] as const) {
      const m = buildLateClockInMessage({ rawMinutes: minutes, rule, dailyWage: 1000 });
      expect(m?.amount).toBe(kes);
      expect(m?.amount).toBe(calculateLatenessDeduction(minutes, rule, 1000).amount);
    }
  });

  it("says 1 minute in the singular", () => {
    expect(buildLateClockInMessage({ rawMinutes: 1, rule, dailyWage: 1000 })?.text).toBe(
      "You're 1 minute late. KES 50 will be deducted.",
    );
  });

  it("stays a lateness charge at 300 minutes and becomes an absent day at 301 (daily wage 1,000)", () => {
    const at300 = buildLateClockInMessage({ rawMinutes: 300, rule, dailyWage: 1000 });
    expect(at300?.convertedToAbsence).toBe(false);
    expect(at300?.amount).toBe(500);
    const at301 = buildLateClockInMessage({ rawMinutes: 301, rule, dailyWage: 1000 });
    expect(at301?.convertedToAbsence).toBe(true);
    expect(at301?.amount).toBe(1000);
    expect(at301?.text).toContain("counted as an absent day");
    expect(at301?.text).toContain("KES 1,000 will be deducted");
  });

  it("converts even the first block when the salary is very low", () => {
    // daily wage 99: first block 50 is more than half
    const m = buildLateClockInMessage({ rawMinutes: 5, rule, dailyWage: 99 });
    expect(m?.convertedToAbsence).toBe(true);
    expect(m?.amount).toBe(99);
    // daily wage 100: exactly half is not converted
    expect(buildLateClockInMessage({ rawMinutes: 5, rule, dailyWage: 100 })?.convertedToAbsence).toBe(false);
  });

  it("promises no amount when the daily wage is unknown", () => {
    const m = buildLateClockInMessage({ rawMinutes: 45, rule, dailyWage: null });
    expect(m?.text).toBe("You're 45 minutes late.");
    expect(m?.amount).toBeNull();
  });

  it("returns null when not late", () => {
    expect(buildLateClockInMessage({ rawMinutes: 0, rule, dailyWage: 1000 })).toBeNull();
  });
});
