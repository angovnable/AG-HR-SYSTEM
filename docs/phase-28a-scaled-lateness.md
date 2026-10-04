# Phase 28A — Scaled Lateness Deduction: backend rule engine (FR-LAT-01 … 08)

**Scope:** database rule engine, day-close, notifications, TypeScript mirror, tests. **No UI.** Phase 28B (UI + display consistency) follows. This file is the hand-off note for the 28B agent.

## 1. Files

| File | What |
|---|---|
| `supabase/migrations/0028_scaled_lateness_deduction.sql` | the only migration (next free number was 0028; repo had 0001–0027) |
| `supabase/tests/phase28a_lateness.test.sql` | formula table, cap, low salary, snapshot, notifications, closed period, holiday, idempotency — **80 assertions** |
| `supabase/tests/phase28a_day_close_regression.test.sql` | leave exemption, holiday skip, admin summary, plain absence — passes on the OLD (0027) and NEW (0028) bodies, fails on the 0006 body |
| `src/lib/payroll/deductions.ts` / `.test.ts` | TypeScript mirror (25 tests; the old FR-PAY-02 `calculateLateDeduction` is removed, nothing imported it) |
| `src/lib/types/database.types.ts` | hand-edited for the new columns (same as Phase 27; `npm run db:types` will regenerate equivalently) |

## 2. Names (exact)

**`organization_settings`** (per organisation)
- `late_first_block_minutes integer not null default 30` (check 1–480)
- `late_first_block_amount_kes numeric(10,2) not null default 50` (check ≥ 0)
- Per-minute rate = amount ÷ minutes, **derived, never stored**.
- `late_deduction_rate_kes_per_hour` is **deprecated and unread by SQL**, but still present (the settings page/action still write it — 28B replaces that).
- Grace stays `work_locations.grace_period_minutes`.

**`deductions`** (rule snapshot, written by day-close; NULL / false on every older row, on plain absences and on manual rows)
- `late_minutes integer` — raw minutes from the official start time
- `rule_block_minutes integer`, `rule_block_amount_kes numeric(10,2)` — the rule in force when written
- `converted_from_lateness boolean not null default false` — only ever true with `deduction_type = 'absent'` (check)
- Snapshot is all-or-nothing (check). New lateness rows store `hours_late = NULL`.
- A converted row is `deduction_type = 'absent'`, `amount = daily wage`, `converted_from_lateness = true`; the `attendance_days` row stays `'late'`.

**Functions** (all in `public`)
- `calc_lateness_charge(p_minutes_late int, p_block_minutes int, p_block_amount numeric, p_daily_wage numeric default null)` → `(charge_amount, lateness_amount, converted)`. Pure/immutable, the one SQL implementation of the formula and cap. Mirrored by `calculateLatenessDeduction()`.
- `non_deductible_day_reason(p_employee_id uuid, p_work_date date) returns text` — `'public_holiday'` or NULL.
- `is_non_deductible_day(p_employee_id uuid, p_work_date date) returns boolean`.
- Execute is **service_role only** (revoked from public/anon/authenticated). SECURITY DEFINER functions (e.g. `record_clock_event`) can call them; a signed-in client cannot call them directly.

## 3. The rule as implemented

- Minutes = `attendance_days.late_minutes_since_start` (raw, from official start). Grace only decided `status = 'late'`.
- 1…block → flat amount; beyond → `round(minutes × amount ÷ block)` to the nearest shilling (half up).
- Daily wage = `round(base_salary ÷ working_days_per_month, 2)` (the figure absences already use). If `lateness × 2 > daily wage` (strictly more than half) → one full absent day, **instead of** lateness.
- Table (50 per 30 min): 10→50, 30→50, 31→52, 45→75, 60→100, 90→150. Cap (salary 26,000, 26 days): 300 min→500; 301 min→1,000 absence (lateness would have been 502). Daily wage 100: first block 50 = half → not converted; daily wage 99 → converted.

## 4. Notifications

Constraint `notifications_type_check` restated in full: the 13 types from 0025 **plus `lateness_deduction_admin`**. (The guide lists redefinitions up to 0023; 0025 added `payslip_ready`.) The employee notice **reuses `deduction_applied`**.

| Who | type | title | body | link |
|---|---|---|---|---|
| employee | `deduction_applied` | `Late arrival deduction` | `You were 45 minutes late on 10 Mar 2026. KES 75 has been deducted.` | `/me/payslip?month=YYYY-MM` |
| employee, converted | `deduction_applied` | `Counted as an absent day` | `You were 301 minutes late on 10 Mar 2026. That is more than half a working day, so it was counted as an absent day: KES 1,000 deducted.` | same |
| each active org_admin / hr_admin, **one per late person** | `lateness_deduction_admin` | `Late arrival deduction` | `Jane Wanjiru: 45 min late on 10 Mar, KES 75 deducted` | `/admin/payroll/employee/<employee id>` |
| admin, converted | `lateness_deduction_admin` | `Late arrival counted as absence` | `Cap Over: 301 min late on 10 Mar, counted as an absent day, KES 1,000 deducted` | same |
| admins (unchanged) | `day_close_summary` | `Attendance summary for …` | `N on time, N late, N absent, N on leave.` | `/admin` |

- Amounts: whole shillings print as `KES 75`; amounts with pence print `KES 96.15`. Singular `1 minute`.
- **No row and no notice** when within grace, when there are no raw minutes (e.g. an admin override to "late" with no clock-in time), or when the day is non-deductible. No notice for a zero charge (zero salary).
- Notices are sent only when the row was **actually inserted** — a re-run, or a closed pay period (the 0021 guard drops the row and sends its own `pay_period_blocked`), notifies nobody. They sit in their own exception block, so a notification failure can never abort the payroll batch.
- `notify_on_deduction_insert()` was redefined (identical to 0023 plus one early return): rows with `late_minutes` set are skipped there, because day-close announces them. Plain absences, manual rows and legacy hourly `late` rows notify exactly as before.

## 5. What the day-close change does (`run_day_close()`)

Diff of the 0008 body against the 0028 body is five hunks (full diff: `run_day_close_0008_vs_0028.diff` in the hand-over package):
1. **Declarations / header:** `v_hours_late`, `v_amount` removed; `v_raw_minutes`, `v_charge`, `v_new_id`, `v_amount_text`, `v_minutes_text`, `v_late_deductions`, `v_late_converted` added; WARNING comment extended (items 2 and 4).
2. **Holiday skip:** the inline `public_holidays` EXISTS became `public.is_non_deductible_day(v_employee.id, p_work_date)`. Same position, same effect.
3. **Late branch** rewritten (the only behavioural change): raw minutes → skip if ≤ 0; skip if `working_days_per_month` is 0; skip if any late/absent row already exists for that day (even reversed or pre-28) so a converted absence can never stack on an old row; `calc_lateness_charge()`; insert with rule snapshot `RETURNING id`; skip counting/notifying if nothing was inserted; employee + per-admin notices.
4. **Return object** gains `late_deductions_recorded` and `late_converted_to_absence`.
5. Unchanged, **byte-identical** (verified by diff): the work-week skip, the leave-exemption block, the absent branch, and the FR-NOT-04 summary pass. Grants unchanged.

One metric nuance: `deductions_recorded` now counts rows actually inserted in the late branch; the (untouched) absent branch still counts attempts, as it always did.

## 6. Extension points for later phases

`non_deductible_day_reason()` has marked `EXTENSION POINT` comments for Phase 29 (`'closure_day'`) and Phase 31 (`'post_night_shift'`). Extend **that function**, do not add another skip inside day-close. Phase 31's "held while the night shift is pending" (judgement call #11) needs a third outcome, so the return type will need a deliberate extension. The overtime job and clock-in classification should call the same function. The work-week day-of-week check intentionally stays inline in day-close (an org rule, not a per-employee exemption).

## 7. Test results (local Postgres 16 with Supabase shims, all 28 migrations applied from scratch)

- `phase28a_lateness.test.sql`: **80 passed**, 0 failed.
- `phase28a_day_close_regression.test.sql`: passes on the **0027 (old) body** and the **0028 body**; fails on the 0006 body (mutation check: "one absent row created (e3) (expected 1, got 2)").
- Older suites, 0027 schema vs 0028 schema (identical): `phase19` 37/0, `phase20` 41/0, `phase27` 28/0.
- `phase21_pay_notifications`: fails at its first assertion on **both** schemas in my shim (it reads another user's notifications under RLS as the admin). Its deduction-notice assertions (zero-amount, hours wording, manual reason, reversal) pass on both when the RLS-only lines are removed. Not touched.
- Vitest: **204 passed** (188 before; the 9 old FR-PAY-02 tests replaced by 25). `tsc --noEmit` clean, eslint clean on changed TS.
- Not run: the app itself, a real Supabase instance, pg_cron.

## 7b. Judgement calls made in 28A (change if you disagree)
1. Existing orgs get the defaults 30 min / KES 50 at migration; a customised hourly rate is **not** converted.
2. `working_days_per_month = 0` now skips lateness (the cap needs a daily wage), like the absent branch; previously lateness was still charged.
3. A `late` day with no raw minutes writes nothing (previously a KES 0 row + KES 0 notice).
4. Flat first-block amount is stored/charged as set (not rounded to whole shillings); only the per-minute part rounds.
5. Admin notices go to every active org_admin and hr_admin, as the day-end summary does.

## 8. Known gaps → for 28B or a follow-up

- **Settings screen** (`organization-settings-form.tsx`, `src/app/(admin)/admin/settings/page.tsx`, `updateOrganizationSettings` in `src/lib/payroll/actions.ts`) still reads/writes `late_deduction_rate_kes_per_hour`. Needs the two new fields (block 1–480, amount ≥ 0) and a preview, e.g. "KES 50 for the first 30 min, then ≈ KES 1.67 per minute".
- **TS notification type:** `NotificationType` (`src/lib/types/enums.ts`) and `TYPE_ICON: Record<NotificationType, string>` (`notification-bell.tsx`) don't know `lateness_deduction_admin`. I did not touch them (the Record would fail typecheck without a UI edit). The bell should group same-day items; there is no structured date field, so group by type + `created_at` date (or parse the body).
- **Display of new rows:** `payslip-model.ts`, `payslip-data.ts` (select list), the admin employee payroll page and the CSV export use `hours_late`, which is now NULL on new rows. They need `late_minutes` and the "converted from lateness" label. Live preview: `calculateLatenessDeduction(minutes, {blockMinutes, blockAmountKes}, calculateAbsenceDeduction(salary, workingDays))`.
- **Closed-period snapshot:** `close_pay_period()` (0022) stores per-deduction `lines` with fixed keys (`id, work_date, type, amount, reason, hours_late`), so the new snapshot fields and the converted flag will **not** appear on payslips of closed periods. Fixing it means redefining `close_pay_period()` — I did not, as it's outside 28A. Rows themselves keep the rule, so nothing is lost.
- **Holiday display (guide request 6):** `record_clock_event()` still doesn't read holidays (confirmed), so a holiday clock-in is still stored as `late`; views, reports and the live message must use the helper. Safe to call from `record_clock_event()` (SECURITY DEFINER). Day-close already ignores it.
- **Admin override** (`overrideAttendanceDay`) doesn't set `late_minutes_since_start`, so a manual "late" produces no deduction.
- `record_clock_event()` rounds raw minutes **up** from seconds (`ceil`), so 30 min 10 s counts as 31.
- Summary notice is still not idempotent on re-run (pre-existing, documented since 0006).
- SRS: FR-PAY-02's worked examples are superseded by the table above; the SRS v1.3 addendum text is not in the repo and I did not edit it.
- `supabase/diagnostics/` has no Phase 28 verification script yet (Phase 27 has one).

## 9. Verify against the LIVE database before deploying 0028

The repo and production have drifted before (0009/0010).
1. `select pg_get_functiondef('public.run_day_close(date)'::regprocedure);` — should match 0008 (leave check, holiday check, summary, hours formula).
2. `select pg_get_constraintdef(oid) from pg_constraint where conname='notifications_type_check';` — should be the 13 types from 0025. **`select distinct type from public.notifications;` must be a subset of the 14 types in 0028** — `ADD CONSTRAINT` validates existing rows and will fail the whole migration if production holds anything else.
3. `select pg_get_functiondef('public.notify_on_deduction_insert()'::regprocedure);` — should match 0023.
4. Triggers on `deductions`: `deductions_notify_on_insert`, `deductions_guard_closed_period_insert/update`, `deductions_notify_on_reversed`, `deductions_set_updated_at`.
5. `organization_settings`: current `late_deduction_rate_kes_per_hour` values per org (these are replaced by the 30/50 defaults), `working_days_per_month` (non-zero), `working_days_of_week`.
6. `work_locations.grace_period_minutes` and `start_time` per location; the day-close cron job exists (`select * from cron.job`).
7. Existing `deductions` rows with `deduction_type='late'` and `amount = 0` (pre-28; they stay as they are and block re-processing of those days).
8. `public_holidays` contents for the coming weeks.
9. After deploying: `select * from public.calc_lateness_charge(31,30,50,1000);` → `52 | 52 | f`, then `select public.run_day_close(<a past date>)` on a copy/staging first.

**Tell the client before go-live:** per judgement call #1, 11 minutes late with a 10-minute grace now costs KES 50, where before anything under an hour cost nothing.
