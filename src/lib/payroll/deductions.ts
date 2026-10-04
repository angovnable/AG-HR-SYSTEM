/**
 * Mirrors the deduction math in the database — that SQL is authoritative for
 * what gets stored and billed (FR-PAY-07: never client-alterable). These
 * exist for unit testing against the confirmed worked examples and for
 * client-side preview (e.g. the live clock-in message
 * "You're 45 minutes late. KES 75 will be deducted.").
 *
 *   calculateLatenessDeduction -> public.calc_lateness_charge()   (0028_scaled_lateness_deduction.sql)
 *   calculateAbsenceDeduction  -> the absent branch of public.run_day_close()  (0004/0008, unchanged)
 *
 * KEEP BOTH IN SYNC BY HAND if a formula ever changes — and change the matching
 * tests on both sides: supabase/tests/phase28a_lateness.test.sql and
 * src/lib/payroll/deductions.test.ts carry the same table and the same cap example.
 */

/** The per-organisation lateness rule (organization_settings.late_first_block_*). */
export interface LatenessRule {
  /** Length of the flat first block, in minutes (default 30). */
  blockMinutes: number;
  /** Flat KES charged for 1..blockMinutes minutes late (default 50). */
  blockAmountKes: number;
}

/** Defaults for a new organisation: KES 50 for the first 30 minutes, then KES 50 per 30 min (≈ 1.67/min). */
export const DEFAULT_LATENESS_RULE: LatenessRule = { blockMinutes: 30, blockAmountKes: 50 };

export interface LatenessCharge {
  /** What is actually charged: the lateness amount, or the full daily wage when converted. */
  amount: number;
  /** What lateness alone would cost, before the daily cap. */
  latenessAmount: number;
  /** True when lateness exceeded half the daily wage and a full absent day is charged instead. */
  convertedToAbsence: boolean;
}

/**
 * FR-LAT-02/03 — scaled lateness charge, replacing FR-PAY-02 (hours × rate).
 *
 * Minutes are RAW minutes from the official start time (attendance_days
 * .late_minutes_since_start), never grace-adjusted; grace only decides whether the
 * day counts as late at all (see classify.ts).
 *
 *   - 1 .. blockMinutes   -> flat blockAmountKes
 *   - beyond blockMinutes -> round(minutes × blockAmountKes ÷ blockMinutes) to the nearest shilling
 *   - if that is MORE than half the daily wage, charge one full absent day (the
 *     daily wage) instead — never both. Exactly half is not converted.
 *
 * Worked table (50 per 30 min): 10→50, 30→50, 31→52, 45→75, 60→100, 90→150.
 * Cap example: daily wage 1,000: 300 min → 500; 301 min → absence of 1,000.
 *
 * @param rawMinutesSinceStart whole minutes from official start to clock-in; 0 or less = not late = no charge
 * @param dailyWage base salary ÷ working days per month (see calculateAbsenceDeduction). Omit/null = no cap.
 */
export function calculateLatenessDeduction(
  rawMinutesSinceStart: number,
  rule: LatenessRule,
  dailyWage?: number | null,
): LatenessCharge {
  const { blockMinutes, blockAmountKes } = rule;
  if (!(blockMinutes > 0)) {
    throw new Error(`calculateLatenessDeduction: first-block length must be positive (got ${blockMinutes})`);
  }
  if (!(blockAmountKes >= 0)) {
    throw new Error(`calculateLatenessDeduction: first-block amount must be >= 0 (got ${blockAmountKes})`);
  }

  if (!(rawMinutesSinceStart > 0)) {
    return { amount: 0, latenessAmount: 0, convertedToAbsence: false };
  }

  // Work in integer cents so rounding can never drift from the SQL numeric maths.
  const blockAmountCents = Math.round(blockAmountKes * 100);
  let latenessCents: number;
  if (rawMinutesSinceStart <= blockMinutes) {
    latenessCents = blockAmountCents; // flat first block
  } else {
    // round-half-up of (minutes × amount ÷ block) to whole shillings, in integers:
    // round(n/d) = floor((2n + d) / 2d), with n in cents and d = blockMinutes × 100 cents.
    const n = rawMinutesSinceStart * blockAmountCents;
    const d = blockMinutes * 100;
    latenessCents = Math.floor((2 * n + d) / (2 * d)) * 100;
  }
  const latenessAmount = latenessCents / 100;

  if (dailyWage != null && latenessCents * 2 > Math.round(dailyWage * 100)) {
    return { amount: dailyWage, latenessAmount, convertedToAbsence: true };
  }
  return { amount: latenessAmount, latenessAmount, convertedToAbsence: false };
}

/**
 * FR-PAY-04: a full-day absence costs a proportion of the employee's
 * daily salary (base monthly salary ÷ configured working days/month),
 * independent of the lateness formula above. This is also the "daily wage"
 * the lateness cap compares against.
 */
export function calculateAbsenceDeduction(
  baseSalary: number,
  workingDaysPerMonth: number,
): number {
  if (workingDaysPerMonth <= 0) return 0;
  return Math.round((baseSalary / workingDaysPerMonth) * 100) / 100;
}
