# Phase 29 — Company Closure Days Against Annual Leave (FR-CLS-01 … 09)

Client request 2: the admin declares when the organisation is closed; those working days come off every employee's **annual** leave automatically.

## What changed
| Area | Delivered |
|---|---|
| **Migration `0030_company_closures.sql`** | `company_closures` + `closure_exemptions` (RLS: org members read; **no write policies**). `closure_charge_dates()` is the single charge rule. `leave_balances()` gains `closure_days` and `remaining = allowance + adjustments − approved − pending − closure days` (Annual only). `leave_days_in_year()` and `leave_requests_compute_days()` now take the employee so a request overlapping a closure is not charged twice. `non_deductible_day_reason()` gains `'closure_day'`. Three audited writers: `create_/update_/delete_company_closure()`. Notification type `company_closure` (constraint restated in full). |
| **`run_day_close()`** | **Not redefined.** It already asks `non_deductible_day_reason()`, so closure days produce no absence or lateness for non-exempt staff; exempt staff keep normal rules. |
| `/admin/closures` | List, create, edit, delete. Live preview ("6 working days charged · Excluded: 25 Dec, 26 Dec, 1 Jan, and Sunday"), year split, amber warning for a well-known holiday that is inside the range but not recorded, exemption picker, reason box when the closure has started. After saving: counts charged / notified, shortfalls, existing deductions on closure days. |
| Settings → Public holidays | "Suggest Kenyan holidays for {year}" (this year and next): review, untick, add. Nothing is added silently. |
| Leave balances report | **Closure** column, CSV column "Company closure", and a **Needs attention** card for people a closure pushed below zero. |
| `/me/leave` | "Company closure: N days" line on the Annual card, a Company closures list (days charged, or "you are working through this"), request-form preview excludes closure dates. |
| `/admin/leave` | Approval preview excludes closure dates the same way. |

## Rules implemented
- **Counting:** working days of the organisation's work week, minus declared public holidays, on/after the employee's start date, minus exempt staff. Example (tested): 23 Dec 2025 – 1 Jan 2026, Mon–Sat, holidays 25 Dec, 26 Dec, 1 Jan → **23, 24, 27, 29, 30, 31 Dec = 6 days → 15 of 21 left**. (The guide's list names 28 Dec, which is a Sunday in 2025; the total of 6 is the same.)
- **Dynamic:** nothing is stored per employee; editing or deleting a closure fixes every balance. Spanning two years splits by calendar year.
- **Shortfall:** balance goes negative; the Phase 25 guard blocks further Annual requests; the report lists the person; the admin fixes it with an adjustment.
- **Edits:** if a closure has started (or is moved into the past) create/edit/delete require a reason, audit-logged with before/after.
- **Notifications:** on create, edit and delete each affected employee gets dates, days charged and new balance (a negative balance reads "short by 3 days; an administrator will make an adjustment"). Unchanged people are not re-notified on an edit.
- **Attendance:** a closure day is non-deductible for every non-exempt employee, including one hired mid-closure (only the leave *charge* is limited to their start date).

## Judgement calls (change at sign-off if you disagree)
1. **Overlapping closures are refused** (edit the existing one) so no date is charged twice. 2. **Maximum 121 days** per closure (typo guard; also a DB check). 3. A closure created/moved over days that **already ran through day-close** does not auto-reverse deductions (they may sit in a closed period); the save result tells the admin how many exist. 4. Suggested holidays leave out Eid and any 10 October holiday (dates/names moved in recent years); the UI says so. Sunday holidays move to the next non-holiday day, per the Public Holidays Act. 5. A leave request's stored `days_requested` excludes closure days **as at submission**; balances are always recalculated live.
6. **Go-live gate (guide #9):** the client must confirm that charging a shutdown to annual leave is lawful under their contracts and Kenyan labour law before using it on real data.

## Tests
- `supabase/tests/phase29_company_closures.test.sql`: **72 assertions** (worked example, start dates, exemptions, no double charge, shortfall + guard, notices, day-close incl. holiday and leave exemption, edit/delete/audit, overlap and validation, RLS and cross-tenant). Run on PostgreSQL 16 with Supabase shims, all 30 migrations from scratch. The 28A, 28B, 27, 19 and 20 suites still pass.
- Vitest: **262 passed** (+30: preview, Kenyan holidays, balance/closure maths). `tsc --noEmit` clean, eslint 0 errors (4 pre-existing warnings), `next build` succeeds.
- Not run: the app against a real Supabase project, Realtime, pg_cron. `phase21_pay_notifications` fails on the local shim before and after this change (pre-existing).

## Deploy
1. Production check first (as in earlier phases): `pg_get_functiondef` of `leave_balances`, `leave_requests_enforce_balance`, `leave_balance_after`, `leave_requests_compute_days`, `non_deductible_day_reason` should match 0027/0005/0028; `select distinct type from notifications` must be a subset of the 14 types in 0028. 0030 replaces all of these.
2. Apply `0030_company_closures.sql`. `database.types.ts` is hand-edited; `npm run db:types` will regenerate it equivalently.
3. Add the year's public holidays (Settings) **before** declaring a closure.
4. Demo: add the holidays, create the 23 Dec – 1 Jan closure with one exempt guard, check Jane's `/me/leave` (6 days, 15 left), the report column and CSV, the bell notice, then delete it and watch 21 return.
