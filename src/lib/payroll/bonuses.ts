/**
 * Phase 20 — pure helpers for bonus awards and net pay (unit-tested).
 * The database (award_bonuses / reverse_bonus) re-validates everything; this
 * exists so the form can show the total cost before anything is sent and so
 * "net = base + bonuses - deductions" lives in exactly one place.
 */

export const BONUS_CATEGORIES = ["performance", "holiday", "overtime", "commission", "other"] as const;
export type BonusCategory = (typeof BONUS_CATEGORIES)[number];

export const BONUS_CATEGORY_LABEL: Record<BonusCategory, string> = {
  performance: "Performance",
  holiday: "Holiday",
  overtime: "Overtime",
  commission: "Commission",
  other: "Other",
};

export type Award = { employeeId: string; amount: number };

/** Round to cents the same way the database does. */
export function toCents(amount: number): number {
  return Math.round(amount * 100);
}

export function parseAmount(raw: string): number | null {
  const n = Number(raw.replace(/,/g, "").trim());
  if (!raw.trim() || !Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 100) / 100;
}

/**
 * Turn a selection into awards. "same" gives everyone `sameAmount`;
 * "each" uses the per-person amounts typed in (missing/invalid → error).
 */
export function buildAwards(
  employeeIds: string[],
  mode: "same" | "each",
  sameAmount: string,
  perPerson: Record<string, string>,
): { ok: true; awards: Award[] } | { ok: false; error: string } {
  if (employeeIds.length === 0) return { ok: false, error: "Choose at least one employee." };
  const awards: Award[] = [];
  for (const id of employeeIds) {
    const amount = parseAmount(mode === "same" ? sameAmount : (perPerson[id] ?? ""));
    if (amount == null) {
      return {
        ok: false,
        error: mode === "same" ? "Enter an amount greater than zero." : "Every selected employee needs an amount greater than zero.",
      };
    }
    awards.push({ employeeId: id, amount });
  }
  return { ok: true, awards };
}

/** Sum in integer cents so 0.1 + 0.2 style drift can't reach the confirmation screen. */
export function totalCost(awards: Award[]): number {
  return awards.reduce((sum, a) => sum + toCents(a.amount), 0) / 100;
}

/**
 * FR-BON-05 / FR-OTM-06 / FR-NSH-08:
 * net = base + bonuses + overtime + night shifts − deductions.
 * `overtime` and `nightShift` are last and optional so every earlier caller is unchanged.
 */
export function netPay(base: number, bonuses: number, deductions: number, overtime = 0, nightShift = 0): number {
  return (toCents(base) + toCents(bonuses) + toCents(overtime) + toCents(nightShift) - toCents(deductions)) / 100;
}
