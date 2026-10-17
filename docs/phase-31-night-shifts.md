# Phase 31 — Night Shifts (FR-NSH-01 … 10)

Client request 8: an employee applies for a pre-agreed night shift, the admin approves it after it is done, and one flat amount is paid on the payslip. Attendance for the shift and the following day is handled so nobody is wrongly deducted.

Migration `0033_night_shifts.sql` (rebased on 0032's `_record_clock_event_core()`), SQL tests `supabase/tests/phase32_night_shifts.test.sql`.

## What changed
| Area | Delivered |
|---|---|
| **Database (0033)** | `organization_settings.night_shift_amount_kes` (0 = off) and `night_shift_window_start` (default 18:00). Append-only `night_shifts` ledger (employees read their own, staff the org; no client write policy). RPCs `apply_/approve_/reject_/cancel_/reverse_night_shift()` and audited `update_night_shift_settings()`. `non_deductible_day_reason()` gains `post_night_shift`; `_record_clock_event_core()` attaches the night's clock-in to the shift; `run_day_close()` is now a wrapper over `day_close_core(date, employee, send_summary)` so one employee/date can be re-run; overtime is superseded/restored; pay snapshot carries `total_night_shift`, `night_shift_count`, `night_shift_lines`. Notification constraint restated in full (+4 types). |
| **Admin** `/admin/night-shifts` | Amount + night-window settings, "record on behalf", needs-a-decision list (approve once the date has passed, reject with reason), month view with Reverse. Added to the nav. |
| **Employee** `/me/night-shifts` | Apply, withdraw a pending one, see decisions and pay. Added to the nav. |
| **Pay pipeline** | `netPay(base, bonuses, deductions, overtime, nightShift)`; payslip model/PDF/screen get one "Night shift × N" earnings line; payroll table (+ mobile cards), CSV (open and closed months), "This month" card, month summary and the pay snapshot all include it. Reversed shifts only raise the "Reversed adjustments" footnote. |
| **Clock-in** | A night clock-in shows "Clocked in … for your night shift — no lateness applies." Held days show "Awaiting night-shift decision". |
| **Bell / realtime** | Icons for the four new types; `night_shift_approved` / `night_shift_reversed` refresh the live pay card. |
| **Payroll page** | Banner for night shifts still pending in the month (like overtime). |

## Rules (guide)
Pre-agreed outside the system; employee applies for today or later (admin may record up to 31 days back); one active shift per employee per date; approval only after the shift date has passed, pays the amount in force at approval into the month of the shift's **start** date; rejection needs a reason. The night's clock-in is never late and creates no attendance row; the shift date itself follows normal rules; the **following day** is skipped — **held** while the shift is pending, final on approval, re-run for that employee/date on rejection, withdrawal or reversal. Night and overtime never pay the same hours.

## Judgement calls
See the header of `0033_night_shifts.sql` (night window default 18:00; start-date pay period; reversal releases the hold; fourth type `night_shift_reversed`; employee withdrawal; an already-closed following day is reported, not rewritten; re-run in a closed period is refused with a notice).

## Tests
- SQL: `phase32_night_shifts` 147 assertions pass on PostgreSQL 16 with a minimal Supabase shim, all 33 migrations applied from scratch. Earlier suites still pass: 19, 20, 27, 28A ×2, 28B, 29, 30, 31 (clock time).
- Vitest: 330 passed (+21: night-shift calc, `netPay`, month summary, payslip model incl. agreement with the summary). `tsc --noEmit` clean; `eslint` 0 errors (4 pre-existing warnings).
- Not run: `next build` (the sandbox symlinked `node_modules` outside the project root), the app against a real Supabase project, Realtime, pg_cron.

## Deploy
1. Apply `0033` only (`0032_server_authoritative_clock_time.sql` is the clock-time fix and is already applied; 0033 builds on it and redefines `_record_clock_event_core`, `day_close_core`, `close_pay_period`, overtime functions and the notification constraint). Production check first: `select distinct type from notifications` must be a subset of the 19 earlier types.
2. `database.types.ts` is hand-edited; `npm run db:types` will regenerate it equivalently.
3. On `/admin/night-shifts` set the amount (0 = off) and confirm the night window.
4. Demo: Jane applies for tonight → admin bell; Jane clocks in after 18:00 (no late); next morning no deduction (held); after the date passes the admin approves → Jane's bell, "This month", payslip line, payroll CSV; reverse it and watch the figures drop and the following day re-evaluate.
