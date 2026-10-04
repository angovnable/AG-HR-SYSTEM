# Phase 28B — visibility and holiday consistency

Builds on 28A (`docs/phase-28a-scaled-lateness.md`). **No change** to the lateness formula, the cap, or `run_day_close()`.

## 1. What changed

| Area | Change |
|---|---|
| **Migration `0029_holiday_clock_in_and_snapshot_labels.sql`** | (1) `attendance_days.non_deductible_reason text`. (2) `record_clock_event()` now calls `non_deductible_day_reason()`; on a non-deductible day the first clock-in is stored `on_time`, 0 minutes, with the reason; the JSON result gains `late_minutes_since_start` and `non_deductible_reason`. (3) Back-fill of system-written rows on holidays (manual overrides untouched). (4) `close_pay_period()` (0022 body) redefined only to add `late_minutes` and `converted_from_lateness` to each snapshot line. No notification type change. |
| Settings screen | Replaced the hourly-rate field with **First block (minutes)** and **First block amount (KES)** and a read-only derived per-minute line. Validation in `lateness-settings.ts` (1–480 minutes, KES 0–10,000, ≤ 2 decimals), applied in the form and in `updateOrganizationSettings`. The deprecated `late_deduction_rate_kes_per_hour` is no longer written. |
| Live clock-in message | `buildLateClockInMessage()` calls `calculateLatenessDeduction()` (the 28A TS mirror). "You're 45 minutes late. KES 75 will be deducted." / "...more than half a working day, so it will be counted as an absent day: KES 1,000 will be deducted." Holiday: "Clocked in — public holiday, so no lateness applies." |
| Holiday display | Employee home badge, employee attendance list, admin employee report: "Public holiday" instead of a status/late text. Admin reports overview and employee report **exclude** non-deductible days from the counts and attendance rate. Attendance CSV gets a trailing `Day Type` column. |
| Bell | `lateness_deduction_admin` type known; same-day items collapse into "N late arrival deductions today — KES X in total", tap to expand to each person (each still links to that person's payroll page). Fetch limit 20 → 50. Grouping key = type + Nairobi calendar day. |
| "Converted from lateness" label | Payslip (open month and closed snapshots written from now on), admin employee payroll deductions list (table + cards), "This month" card note. The payroll CSV lists totals only, so it needed no change. |
| Notification types | Employee notices reuse `deduction_applied`; admin notices use `lateness_deduction_admin`. Both display correctly. |

New/changed TS files: `src/lib/payroll/lateness-message.ts`, `lateness-settings.ts`, `src/lib/attendance/day-display.ts`, `src/lib/notifications/group.ts` (each with tests); edits to `payslip-model.ts`, `payslip-data.ts`, `month-summary.ts`, `actions.ts`, `enums.ts`, `database.types.ts` (hand-edited, add `non_deductible_reason`), `clock-in-widget.tsx`, `notification-bell.tsx`, `organization-settings-form.tsx`, `this-month-card.tsx`, the `me`, `me/attendance`, admin `settings`, `reports`, `reports/employee`, `payroll/employee` pages, and the attendance export route.

## 2. Tests

- `supabase/tests/phase28b_holiday_clock_in.test.sql`: **28 assertions** (ordinary late clock-in, holiday clock-in/clock-out/repeat, day-close still skips the holiday, the back-fill statement, converted row snapshot keys). Run on PostgreSQL 16 with Supabase shims, all 29 migrations applied from scratch.
- The 28A suites still pass on the 0029 schema: `phase28a_lateness` 80 pass, `phase28a_day_close_regression` 19 pass.
- Vitest: **232 passed** (204 after 28A). `tsc --noEmit` clean, eslint 0 errors, `next build` succeeds.
- Not run: the app against a real Supabase project, Realtime, pg_cron, the PDF payslip render.

## 3. Verify on production

1. `select distinct type from public.notifications;` must be a subset of the 14 types in 0028 (already required for 0028).
2. Before applying 0029: `select pg_get_functiondef('public.record_clock_event(text,timestamptz,double precision,double precision,double precision)'::regprocedure);` should match 0004, and `pg_get_functiondef('public.close_pay_period(text)'::regprocedure)` should match 0022. If production differs, **stop** and reconcile; 0029 replaces both bodies.
3. The back-fill touches rows where `public_holidays` has a date and the employee clocked in as `late`. Preview first: `select count(*) from attendance_days a where status='late' and is_manual_override=false and public.non_deductible_day_reason(a.employee_id,a.work_date) is not null;`
4. Employees must be able to read their own organisation's `organization_settings` row (the home page now reads the lateness rule and working days). The 0004 select policy appears to allow it; confirm with an employee login.
5. After deploying: clock in on a declared holiday with a test employee.

## 4. Assumptions and decisions

1. A holiday clock-in is stored as `on_time` + reason (not a new status), so every existing status check, filter and constraint keeps working.
2. Holiday rows are **excluded** from the admin reports' counts and rate. The live admin dashboard still counts them as "On time" (it is a who's-in view).
3. The live message uses raw minutes from the official start time (same figure as the deduction), not the grace-adjusted number shown in attendance lists.
4. If the employee has no base salary or the organisation has 0 working days, the message shows minutes only and promises no amount, matching day-close (which charges nothing then).
5. Admin amount ceiling of KES 10,000 for the first block is a UI/action guard only; the database allows more.
6. Closed periods already snapshotted before 0029 have no converted flag, so a converted absence in one of them still prints as a plain "Absent". Rows themselves keep the flag.

## 5. Noticed but not changed

- The 28A day-close end-of-day summary counts holiday clock-ins as "on time" on a holiday (day-close is out of scope for 28B).
- `overrideAttendanceDay` does not set raw late minutes, so a manual "late" produces no deduction (also noted in 28A).
- `phase21_pay_notifications` and `phase27_leave_types` SQL tests fail on my local shim for permission/RLS reasons unrelated to this change; they were not edited.
- `supabase/diagnostics/` has no Phase 28 verification script.
- Four pre-existing eslint warnings (disciplinary files).

## 6. Manual demo checklist

Setup: an org with defaults (30 min / KES 50), work week including today, a location starting 08:00 with 10 min grace, employee Jane with salary 26,000 and 26 working days (daily wage 1,000). An admin account in another window.

1. **Settings.** Admin → Settings. Block shows 30 and 50, with "about KES 1.67 per minute". Set 0 minutes: error. Set 45 and KES 60: preview updates; save; reload; values persist. Set it back to 30 / 50.
2. **Normal late arrival.** Jane clocks in at 08:55 (55 raw minutes). Message: "You're 55 minutes late. KES 92 will be deducted." (55 × 50 ÷ 30 = 91.67, rounded). Home badge shows Late.
3. **Within grace.** Another employee clocks in at 08:08. "Clocked in — on time." No deduction or notice after day-close.
4. **Beyond the cap.** Use Jane's colleague with the same pay; clock in at 13:05 (305 min): message says it counts as an absent day, KES 1,000. After day-close (Super Admin "run day close" for that date): the payroll page shows an Absent row tagged "Converted from lateness"; the "This month" card notes it; the payslip line reads "Absent day, converted from lateness × 1"; attendance still shows Late.
5. **Holiday.** Add today as a public holiday, clock in at 09:30: "Clocked in — public holiday, so no lateness applies." Badge says "Public holiday"; attendance list shows no late text; run day close: no deduction; admin report counts exclude the day; attendance CSV `Day Type` = Public holiday.
6. **Several lates one morning.** Have 3+ employees clock in late, run day close. Admin bell shows one row "3 late arrival deductions today — KES … in total"; tap it to see each person; tapping a person opens their payroll page. Each employee's own bell shows one "Late arrival deduction" notice with minutes and amount (converted case: "Counted as an absent day").
