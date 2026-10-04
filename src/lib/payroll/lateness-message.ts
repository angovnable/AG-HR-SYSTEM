import { calculateLatenessDeduction, type LatenessRule } from "./deductions";

/**
 * Phase 28B — wording for money amounts and the live clock-in message.
 *
 * No business rule lives here: the amount and the "counted as an absent day"
 * decision both come from calculateLatenessDeduction() in deductions.ts (the
 * TypeScript mirror of public.calc_lateness_charge()). Wording matches the
 * notifications written by run_day_close() in 0028: whole shillings print as
 * "KES 75", amounts with cents as "KES 96.15", thousands separated by commas.
 */
export function formatKes(amount: number): string {
  const cents = Math.round(amount * 100);
  const whole = cents % 100 === 0;
  return `KES ${(cents / 100).toLocaleString("en-US", {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export function pluralMinutes(minutes: number): string {
  return `${minutes} minute${minutes === 1 ? "" : "s"}`;
}

export type LateClockInMessage = {
  text: string;
  /** True when the cap applies and a full absent day will be charged. */
  convertedToAbsence: boolean;
  /** The amount that will be deducted; null when it cannot be previewed. */
  amount: number | null;
};

/**
 * The live message shown right after an employee clocks in past grace:
 * "You're 45 minutes late. KES 75 will be deducted."
 *
 * @param rawMinutes whole minutes from the official start time (NOT grace-adjusted)
 * @param rule the organisation's first-block rule
 * @param dailyWage base salary ÷ working days per month (calculateAbsenceDeduction),
 *   or null when it can't be known (no salary / no working days) — then no amount
 *   is promised, matching day-close, which charges nothing in that case.
 * @returns null when there is nothing to say (not late).
 */
export function buildLateClockInMessage(params: {
  rawMinutes: number;
  rule: LatenessRule;
  dailyWage: number | null;
}): LateClockInMessage | null {
  const { rawMinutes, rule, dailyWage } = params;
  if (!(rawMinutes > 0)) return null;

  const late = `You're ${pluralMinutes(rawMinutes)} late.`;
  if (dailyWage == null || !(dailyWage > 0)) {
    return { text: late, convertedToAbsence: false, amount: null };
  }

  const charge = calculateLatenessDeduction(rawMinutes, rule, dailyWage);
  if (charge.convertedToAbsence) {
    return {
      text: `${late} That is more than half a working day, so it will be counted as an absent day: ${formatKes(charge.amount)} will be deducted.`,
      convertedToAbsence: true,
      amount: charge.amount,
    };
  }
  if (!(charge.amount > 0)) {
    return { text: late, convertedToAbsence: false, amount: null };
  }
  return {
    text: `${late} ${formatKes(charge.amount)} will be deducted.`,
    convertedToAbsence: false,
    amount: charge.amount,
  };
}
