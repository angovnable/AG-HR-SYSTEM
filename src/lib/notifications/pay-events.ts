import type { NotificationType } from "@/lib/types/enums";

/**
 * Phase 21 — notification types that change an employee's month-to-date pay
 * figures. When one arrives live, the "This month" card and payslip page
 * re-fetch so they never show stale totals.
 */
export const PAY_EVENT_TYPES: readonly NotificationType[] = [
  "deduction_applied",
  "deduction_reversed",
  "bonus_awarded",
  "bonus_reversed",
  "overtime_approved",
  "overtime_reversed",
  "night_shift_approved",
  "night_shift_reversed",
  "pay_summary",
];

export function isPayEvent(type: string): boolean {
  return (PAY_EVENT_TYPES as readonly string[]).includes(type);
}
