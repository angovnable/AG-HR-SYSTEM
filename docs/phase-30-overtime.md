# Phase 30 — Overtime (FR-OTM-01 … 10)

Client request 7: when staff work past an admin-set time, the admin is told, approves the overtime, and it is paid at one flat hourly rate on the payslip.

## What changed
| Area | Delivered |
|---|---|
| **Migration `0031_overtime.sql`** | `work_locations.overtime_start_time` (NULL = off at that site), `organization_settings.overtime_rate_per_hour_kes` (0 = off) and `overtime_max_hours_per_day` (default 6). New append-only ledger `overtime_records` (RLS: employees read their own, staff read the org; **no client write policy**), with a freeze/state-machine trigger and a closed-period guard. `run_overtime_check()` (the detector), `approve_/reject_/reverse_overtime()` and the audited `update_overtime_settings()` / `set_location_overtime_start()`. Four notification types added (constraint restated **in full**). The pay snapshot gains `total_overtime` / `overtime_count` / `overtime_lines`; `close_pay_period()` (0029 body) and `notify_on_pay_period_closed()` (0023 body) are redefined to carry it. |
| **`run_day_close()`** | **Not redefined.** Overtime asks the shared `non_deductible_day_reason()` (holiday, closure) for its skip rule; no third copy of it exists. |
| `supabase/cron-setup.sql` | `run-overtime-check` every 15 minutes (run it once in the SQL editor, like the other jobs). |
| `/admin/overtime` (new, in the nav) | Rate + daily maximum card, **Check now** button, "Needs a decision" list (approve with a live "will pay KES X" quote, optional corrected end time + reason, reject with a reason), and a month view of decided records with **Reverse**. |
| Work Locations | Each site card gets an "Overtime starts at" time editor (next to start time and grace). |
| Payslip (screen + PDF), payroll table, CSV, "This month" card, snapshot, pay-summary notice | One "Overtime × N (… hrs … min)" earnings line; **Overtime** column; net = base + bonuses + overtime − deductions everywhere via the single `netPay()`. |
| Bell / enums / pay events | Icons and types for the new notices; `overtime_approved` / `overtime_reversed` refresh the live pay card. |

## Rules implemented
- **Detection.** Every 15 min: anyone whose latest clock event is a clock-in, who is past their site's overtime start, gets **one** record and every active org/HR admin gets **one** notice — "Jane Wanjiru is still clocked in past 21:00 (HQ)." Re-running adds nothing. A spell that runs past midnight still belongs to the evening it began on.
- **Completion.** The first clock-out after overtime began completes the record (`pending`, with the minutes). Events are ordered by `client_captured_at`, not arrival time, so the offline queue can't misorder them.
- **Pay.** Whole minutes past the start × (rate ÷ 60), rounded to the nearest shilling (SQL `overtime_calc_amount()` ⇄ TS `calculateOvertimePay()`; same worked numbers in both test suites). 90 min at KES 500/hr = 750; 80 min = 666.67 → 667; 70 min = 583.33 → 583.
- **Cap.** Paid minutes are capped at the daily maximum (default 6 h); the audit entry keeps the full minutes worked.
- **Forgotten clock-outs.** A record still open at counted-from + the daily maximum is flagged *No clock-out*; it can only be approved with a real end time and a reason, even if the employee clocks out the next morning.
- **No overtime on a public holiday or a closure day** (exempt staff on a closure still get a record, because they must work).
- **Closed period.** Approving or reversing in a closed month is refused with the same wording style as bonuses; rejecting is allowed (no pay effect). Reopen → approve → close again works and the snapshot follows.
- **Append-only.** Decided rows can't be edited; a wrong approval is reversed with a reason and the row stays. Every admin action writes an `audit_log` entry (including the two settings writers).
- **Notices to the employee:** approved ("Your overtime on 10 Mar (1 hr 30 min) was approved: KES 750.00 added to your March pay."), rejected (with the reason), reversed (with the reason).

## Judgement calls (change at sign-off if you disagree)
1. **Pay month = the month of the overtime date**, not the month of approval (consistent with deductions and the guide's night-shift decision). A 31 Mar record approved on 2 Apr pays into March while March is open; if March is closed the admin must reopen it.
2. **One record per employee per date.** A second spell the same night is not tracked separately; the admin corrects the end time when approving.
3. **Clock-in after the start time → pay counts from the clock-in**, not from the start time.
4. **Rest days (e.g. Sunday) still open a record**; time worked is time worked and the admin decides.
5. **`cancelled` (system only):** the employee turns out to have left before the start (a late-synced offline clock-out) or worked under a minute. No notice, no pay, shown greyed in "Decided".
6. **A fourth notification type, `overtime_reversed`**, beyond the three the guide lists (mirrors `bonus_reversed`).
7. **Part-minutes are not paid** (floor), unlike lateness (which rounds up against the employee).
8. **Overtime is off by default**: rate 0 and no site start time. Nothing happens until an admin sets both.
9. The existing **bonus category "Overtime"** is left as is for one-off awards. If you want overtime paid *only* through this phase, retire that category to avoid double payment.

## Phase 31 hooks (not built)
`run_overtime_check()` has a marked `PHASE 31` spot to skip employees with a pending/approved night shift; superseding an existing record needs one more status value and a restore path, left for that phase on purpose.

## Tests
- `supabase/tests/phase30_overtime.test.sql`: **127 assertions** — settings/validation/audit, off switches, the full flow (open → notify once → idempotent → clock-out → approve → exact amount → employee notice), rounding, clock-in after the start, rejection, forgotten clock-out (flag, correction, reasons, bounds), the daily cap, a forgotten clock-out not opening a record every night, an ordinary morning not opening last night, a late-synced offline clock-out (cancelled), a quick break, holiday / closure / exempt staff, rest day, reversal, ledger freeze, RLS and cross-tenant, closed period → reopen → re-close with snapshot, net pay and the pay-summary text. Run on PostgreSQL 16 with Supabase shims, all 31 migrations from scratch. Three deliberate mutations of the SQL (drop the 24 h bound, drop the holiday rule, round up instead of to nearest) were each caught.
- All earlier suites that touch the redefined functions still pass unchanged (19, 20, 27, 28A ×2, 28B, 29). `phase21_pay_notifications` and `phase22_branding` fail on the local shim **identically with and without 0031** (shim limits, as noted in Phase 29).
- Vitest: **291 passed** (+29: calc, payslip model, month summary, `netPay`, pay events). `tsc --noEmit` clean, `eslint` 0 errors (the same 4 pre-existing warnings), `next build` succeeds.
- Not run: the app against a real Supabase project, Realtime, pg_cron.

## Deploy
1. Production check first (as in earlier phases): `pg_get_functiondef` of `close_pay_period` should match 0029 and `notify_on_pay_period_closed` should match 0023; `select distinct type from notifications` must be a subset of the 15 types in 0030. 0031 replaces both functions and the constraint.
2. Apply `0031_overtime.sql`. `database.types.ts` is hand-edited; `npm run db:types` will regenerate it equivalently.
3. Run the new block at the end of `supabase/cron-setup.sql` once (pg_cron). Until then, **Check now** on `/admin/overtime` does the same for your organisation.
4. Set the rate on `/admin/overtime` and an overtime start time on each site in Work Locations.
5. Demo: clock Jane in, press **Check now** after the start time (admin bell shows "still clocked in past 21:00"), clock her out, press **Check now**, approve (quote → amount), check Jane's bell, `/me` "This month", her payslip line and the payroll CSV, then reverse it and watch the figures drop.
