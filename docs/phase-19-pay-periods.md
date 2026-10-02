# Phase 19 — Pay Periods & Monthly Cycle (FR-PRD-01 … 06)

## What changed
The month is now an explicit, auditable object instead of a date range computed on the fly.

| FR | Delivered |
|---|---|
| PRD-01 | `pay_periods` (one row per org per Africa/Nairobi month, `open`/`closed`), opened automatically by `ensure_pay_periods()` (pg_cron job `ensure-pay-periods`, daily 00:05 UTC, idempotent) and by a trigger for new organizations. Current month is backfilled by the migration. |
| PRD-02 | `close_pay_period(period)` – admin only, audited (`pay_period_closed`). Allowed only from **04:00 EAT the day after month end**, i.e. after the 03:15 EAT day-close has recorded the last day. |
| PRD-03 | Triggers on `deductions`: new deductions/manual adjustments, reversals, amount / date / employee / type edits are **rejected** in a closed month with a clear message. |
| PRD-04 | `pay_period_entries` – immutable per-employee snapshot (base salary, total, net, line items). Payroll page, CSV export, `/me/payslip` and the payslip PDF read it for closed months. A PDF generated before a (re)close is detected as stale and re-rendered on next request. |
| PRD-05 | `reopen_pay_period(period, reason)` – reason mandatory, audited (`pay_period_reopened`), snapshot discarded (totals kept in the audit entry). Re-closing re-snapshots. |
| PRD-06 | One month-boundary helper: `src/lib/payroll/period.ts` (SQL mirror: `nairobi_today()`, `pay_period_of()`). The three duplicated `monthBounds()` copies and the UTC `periodBounds` are gone. |

## Behaviours worth knowing
- **System inserts are skipped, not raised.** If `run_day_close` (no `auth.uid()`) would write a deduction into a closed month, the row is skipped so the rest of the day-close still runs, and org admins get a `pay_period_blocked` notification (at most one per admin per period per day). Reopen the period if it should apply.
- **Approving leave retroactively** into a closed month can't reverse the deduction; the leave is still approved and the admin sees a warning listing the dates.
- Salary changes are not pro-rated. A closed month keeps the salary it was closed with; open months use the live salary.
- The CSV export link now takes `?month=YYYY-MM` (was `start`/`end`).
- Payroll "Details" ledger still lists live deductions; edits there on a closed month fail with the guard message.

## Deploy
1. Run `supabase/migrations/0021_pay_periods.sql`.
2. Run `npm run db:types` (replaces the hand-edited additions).
3. Run the new block at the bottom of `supabase/cron-setup.sql` (manual, like the other jobs).
4. Tests: `psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/phase19_pay_periods.test.sql` (37 checks, rolled back); `npx vitest run`.

## Files
New: `0021_pay_periods.sql`, `phase19_pay_periods.test.sql`, `src/lib/payroll/period.ts(+test)`, `src/components/admin/pay-period-controls.tsx`.
Changed: `payroll/actions.ts`, `payslip.tsx`, `leave/actions.ts`, `leave-review-actions.tsx`, `leave-bulk-review.tsx`, admin payroll page, `/me/payslip` page, `api/payroll/export/route.ts`, audit page, notification bell, `enums.ts`, `database.types.ts`, `supabase/cron-setup.sql`.
