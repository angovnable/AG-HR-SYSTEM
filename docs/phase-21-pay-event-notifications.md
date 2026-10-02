# Phase 21 — Pay-Event Notifications & "This month" summary (FR-NTF-01 … 06)

## What changed
| FR | Delivered |
|---|---|
| NTF-01 | New notification types `bonus_awarded`, `bonus_reversed`, `deduction_reversed`, `pay_summary` (type check widened in `0023`). |
| NTF-02 | `bonuses` insert → "KES X bonus awarded: reason", linking to that month's payslip. SECURITY DEFINER trigger; clients still have no insert policy on `notifications`, so nothing can be forged. |
| NTF-03 | Reversals notify: a deduction or bonus flipping `is_reversed` false → true tells the employee, with the admin's reason. |
| NTF-04 | **"This month" card** on `/me` (home) and `/me/payslip` (current open month): month-to-date bonuses, deductions, projected net. Re-renders live when a pay notification arrives (`PayEventRefresh` → `router.refresh()`). |
| NTF-05 | Zero-amount fix: a late deduction with `amount = 0` (under one hour) no longer notifies. Wording now carries the reason — "KES 100.00 deducted for arriving 2 hours late on 03 Oct 2026." / manual reason snippet. |
| NTF-06 | Closing a pay period sends each employee with a snapshot row one `pay_summary`: "October: +KES 800.00 bonuses, -KES 100.00 deductions, net KES 50,700.00." |

## Design notes
- **Summary via trigger, not a third copy of `close_pay_period()`.** An `AFTER UPDATE` trigger on `pay_periods` (open → closed) reads the snapshot rows written earlier in the same transaction. Re-closing after a reopen sends a fresh summary (figures may have changed).
- **Card = payslip figures.** Both use `netPay()`; the payslip page feeds the card its own totals, and `/me` uses `loadMonthSummary()` (same rules: non-reversed rows, Nairobi month bounds).
- **Live refresh reuses the notifications Realtime channel** (already in the publication since 0006/0018), so no publication change is needed and the card always re-reads authoritative server figures.
- Notification failures never block a pay write (each trigger catches its own errors and raises a WARNING).
- Day-close noise: at most one late/absent notification per employee per day — accepted, not batched.
- Notification links now include `?month=YYYY-MM` so a tap opens the right payslip.

## Not included
Optional mid-month summary (guide marks it "confirm"); phone push / email / SMS (out of scope in the guide).

## Deploy
1. Run `supabase/migrations/0023_pay_event_notifications.sql` (after 0022). No type regeneration needed — `notifications.type` is a plain text column.
2. Tests: `psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/phase21_pay_notifications.test.sql` (rolled back); `npx vitest run`.

## Files
New: `0023_pay_event_notifications.sql`, `phase21_pay_notifications.test.sql`, `src/lib/payroll/month-summary.ts(+test)`, `src/lib/notifications/pay-events.ts(+test)`, `src/components/notifications/pay-event-refresh.tsx`, `src/components/employee/this-month-card.tsx`.
Changed: `src/lib/types/enums.ts`, `notification-bell.tsx` (icons), `/me` page, `/me/payslip` page.
