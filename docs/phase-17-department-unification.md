# Phase 17 — Department Unification & Employee Record Editing

Maps to FR-EMP-01 to FR-EMP-07 (Development Guide Extension 2). Migration: `supabase/migrations/0019_department_unification.sql`.

## What changed
- **One source of truth:** `profiles.department_id`. Legacy text (`profiles.department`, `conversations.department`) is frozen read-only for one release; drop both plus the `profiles_freeze_legacy_department` trigger in a later migration.
- **Backfill (in the migration):** case/whitespace-insensitive match of legacy text to existing departments, otherwise a department is created (most common spelling). Several matching departments => left unassigned. Everything is listed in `department_backfill_report` (kinds: `department_created`, `ambiguous_existing_departments`, `id_text_mismatch`). **Review it after applying and assign the ambiguous ones on the employee edit screen.** Backfill writes no history.
- **Messaging:** `can_access_conversation()`, `notify_on_message_insert()`, `list_message_contacts()` and the channel creator use `department_id`. Membership is live: a moved employee loses/gains channels immediately and sees the new channel's history.
- **History:** `employee_department_history` (append-only) + audit entry written by a trigger on every `department_id` change (any code path). `employee_department_on(employee, date)` / `departmentOnDate()` give the department at a past date; the attendance report, attendance CSV and payslip use it so past figures don't change.
- **Edit screen:** name, phone, job title, role, work location, base salary, status, department/position/manager, employment type, contract dates; optional effective date + reason on a department change; department history card. One atomic RPC, `update_employee_record()`. Email is not editable (out of scope).
- **Add employee:** same department/position/manager pickers; server validates same-org references (service-role insert bypasses RLS). Hiring from recruitment passes structure straight into `createEmployee`.
- **Role guard (DB-enforced):** only `org_admin`/`super_admin` change roles; nobody changes their own role; only `super_admin` touches `super_admin`. Audited as `role_changed`.

## Security gaps found and closed
1. An HR admin could promote themselves, and an Org Admin could write `role = 'super_admin'`, via the API (profiles_update allowed any column).
2. An employee could update their own `base_salary`, `full_name` and `work_location_id` (missing from `profiles_guard_self_update`).

## Tests
- `psql … -f supabase/tests/phase17_departments.test.sql` (62 assertions, rolled back).
- Backfill: on a scratch DB at 0018 run `phase17_backfill_seed.sql`, apply 0019, run `phase17_backfill_verify.sql`.
- `phase16_messaging.test.sql` fixtures now use `department_id`; still passes.
- `npm test` (+9 for `departmentOnDate`), `npm run typecheck`, `npm run build` clean.

## Rollout
1. Apply 0019 and deploy the matching build together.
2. Read `select * from department_backfill_report order by issue;`
3. `npm run db:types` (types were hand-edited to match).
