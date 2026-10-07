import type { ClosureHoliday } from "./preview";

/**
 * Phase 29 (FR-CLS-04) — the "suggested Kenyan public holidays for {year}" list.
 *
 * It is a SUGGESTION the admin reviews and confirms; nothing is ever seeded
 * silently. Closure charges depend on the organisation's holiday table, and
 * some Kenyan dates move or are declared late, so a hard-coded list would be
 * wrong in some years. What is deliberately left out is listed in
 * KENYA_SUGGESTION_NOTES and shown next to the suggestions.
 *
 * Included:
 *  - fixed dates: New Year's Day, Labour Day, Madaraka Day, Mashujaa Day,
 *    Jamhuri Day, Christmas Day, Boxing Day;
 *  - Good Friday and Easter Monday (computed from Easter);
 *  - the Sunday rule of the Public Holidays Act: a public holiday that falls on
 *    a Sunday moves to the next day that is not itself a public holiday, added
 *    as "<name> (observed)".
 */
export const KENYA_SUGGESTION_NOTES = [
  "Eid ul-Fitr and Eid ul-Adha are not included: their dates depend on the moon and are declared by the government. Add them when they are announced.",
  "A holiday that has been renamed or newly declared (for example in October) is not included either. Check the government gazette and add it by hand.",
] as const;

type Fixed = { month: number; day: number; name: string };

const FIXED: readonly Fixed[] = [
  { month: 1, day: 1, name: "New Year's Day" },
  { month: 5, day: 1, name: "Labour Day" },
  { month: 6, day: 1, name: "Madaraka Day" },
  { month: 10, day: 20, name: "Mashujaa Day" },
  { month: 12, day: 12, name: "Jamhuri Day" },
  { month: 12, day: 25, name: "Christmas Day" },
  { month: 12, day: 26, name: "Boxing Day" },
];

function iso(year: number, month: number, day: number): string {
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.toISOString().slice(0, 10);
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function isSunday(date: string): boolean {
  return new Date(`${date}T00:00:00Z`).getUTCDay() === 0;
}

/** Western Easter Sunday (anonymous Gregorian algorithm). */
export function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return iso(year, month, day);
}

/** The suggested list for one calendar year, sorted by date. */
export function suggestedKenyanHolidays(year: number): ClosureHoliday[] {
  const easter = easterSunday(year);
  const base: ClosureHoliday[] = [
    ...FIXED.map((f) => ({ date: iso(year, f.month, f.day), name: f.name })),
    { date: addDays(easter, -2), name: "Good Friday" },
    { date: addDays(easter, 1), name: "Easter Monday" },
  ];

  const taken = new Set(base.map((h) => h.date));
  const observed: ClosureHoliday[] = [];
  for (const h of base) {
    if (!isSunday(h.date)) continue;
    // "the next following day not being itself a public holiday"
    let next = addDays(h.date, 1);
    while (taken.has(next)) next = addDays(next, 1);
    taken.add(next);
    observed.push({ date: next, name: `${h.name} (observed)` });
  }

  return [...base, ...observed].sort((a, b) => a.date.localeCompare(b.date));
}
