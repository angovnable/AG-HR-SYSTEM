/**
 * Phase 28B — validation and read-only preview for the two organisation
 * lateness settings (organization_settings.late_first_block_minutes /
 * late_first_block_amount_kes, added in 0028).
 *
 * The database enforces 1..480 minutes and amount >= 0 (0028 check
 * constraints). The UI is stricter on the top end so a typo can't set an
 * absurd charge; the per-minute rate is DERIVED here for display only and is
 * never stored or sent anywhere.
 */
export const LATE_BLOCK_MINUTES_MIN = 1;
export const LATE_BLOCK_MINUTES_MAX = 480;
/** Sanity ceiling for the first-block amount in KES (the database allows far more). */
export const LATE_BLOCK_AMOUNT_MAX_KES = 10_000;

export function validateLatenessSettings(input: {
  blockMinutes: number;
  blockAmountKes: number;
}): string | null {
  const { blockMinutes, blockAmountKes } = input;
  if (
    !Number.isInteger(blockMinutes) ||
    blockMinutes < LATE_BLOCK_MINUTES_MIN ||
    blockMinutes > LATE_BLOCK_MINUTES_MAX
  ) {
    return `First-block length must be a whole number of minutes between ${LATE_BLOCK_MINUTES_MIN} and ${LATE_BLOCK_MINUTES_MAX}.`;
  }
  if (!Number.isFinite(blockAmountKes) || blockAmountKes < 0 || blockAmountKes > LATE_BLOCK_AMOUNT_MAX_KES) {
    return `First-block amount must be between KES 0 and KES ${LATE_BLOCK_AMOUNT_MAX_KES.toLocaleString("en-US")}.`;
  }
  // At most 2 decimal places (the column is numeric(10,2)).
  if (Math.abs(blockAmountKes * 100 - Math.round(blockAmountKes * 100)) > 1e-6) {
    return "First-block amount can have at most 2 decimal places.";
  }
  return null;
}

/** Derived per-minute rate (amount ÷ block length). Display only. */
export function derivedPerMinuteRate(blockMinutes: number, blockAmountKes: number): number {
  if (!(blockMinutes > 0)) return 0;
  return blockAmountKes / blockMinutes;
}

/** "KES 50 for the first 30 minutes, then about KES 1.67 per minute (rounded to the nearest shilling)." */
export function describeLatenessRule(blockMinutes: number, blockAmountKes: number): string {
  const amount = `KES ${blockAmountKes.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  const rate = derivedPerMinuteRate(blockMinutes, blockAmountKes);
  const rateText = `KES ${rate.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return `${amount} for the first ${blockMinutes} minute${blockMinutes === 1 ? "" : "s"}, then about ${rateText} per minute (total rounded to the nearest shilling).`;
}
