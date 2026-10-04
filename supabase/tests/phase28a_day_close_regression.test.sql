-- supabase/tests/phase28a_day_close_regression.test.sql
--
-- run_day_close() regression test (Phase 28A). There was NO test of run_day_close()
-- before this file, and the function has regressed silently before (0006 dropped the
-- FR-LV-05 leave exemption; fixed in 0008). This file pins the three things its own
-- WARNING header lists, plus the plain-absence behaviour:
--   1. approved-leave exemption  (on_leave, no deduction row)
--   2. public holiday skip       (no absent row, no deduction, even with a late clock-in)
--   3. FR-NOT-04 end-of-day admin summary
--   4. plain absence = one daily-wage deduction + the employee's notice
--
-- Deliberately asserts NOTHING about lateness amounts, so the SAME file passes against
-- the pre-Phase-28 body (migrated through 0027) and the new body (through 0028).
-- Lateness is covered by phase28a_lateness.test.sql.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/phase28a_day_close_regression.test.sql
-- One transaction, ROLLED BACK. Never run against production.

begin;

create schema t28r;
create function t28r.eq(p_label text, p_actual text, p_expected text) returns void language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'FAIL: % (expected %, got %)', p_label, p_expected, p_actual;
  end if;
  raise notice 'pass: %', p_label;
end $$;

-- ---------------------------------------------------------------- fixtures
-- 2026-03-10 is a Tuesday; 2026-03-11 (Wed) is declared a public holiday; 2026-03-15 is a Sunday.
insert into auth.users (id, email)
select ('00000000-0000-0000-0000-0000000000' || id)::uuid, email from (values
  ('a1','ann@r.test'),('a2','hal@r.test'),('e1','e1@r.test'),('e2','e2@r.test'),('e3','e3@r.test'),('e4','e4@r.test')
) v(id, email);

insert into public.organizations (id, name) values ('11111111-1111-1111-1111-111111111111', 'Org R');

insert into public.work_locations (id, organization_id, name, latitude, longitude, start_time, grace_period_minutes)
values ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'HQ', -1.28, 36.82, '08:00', 10);

insert into public.profiles (id, organization_id, role, full_name, username, email, status, profile_completed, must_change_password, base_salary, work_location_id) values
  ('00000000-0000-0000-0000-0000000000a1', '11111111-1111-1111-1111-111111111111', 'org_admin', 'Ann Admin', 'ann', 'ann@r.test', 'active', true, false, null, null),
  ('00000000-0000-0000-0000-0000000000a2', '11111111-1111-1111-1111-111111111111', 'hr_admin',  'Hal HR',    'hal', 'hal@r.test', 'active', true, false, null, null),
  ('00000000-0000-0000-0000-0000000000e1', '11111111-1111-1111-1111-111111111111', 'employee', 'Eve On-time', 'e1', 'e1@r.test', 'active', true, false, 26000, 'aaaaaaaa-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-0000000000e2', '11111111-1111-1111-1111-111111111111', 'employee', 'Eli Late',    'e2', 'e2@r.test', 'active', true, false, 26000, 'aaaaaaaa-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-0000000000e3', '11111111-1111-1111-1111-111111111111', 'employee', 'Ada Absent',  'e3', 'e3@r.test', 'active', true, false, 26000, 'aaaaaaaa-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-0000000000e4', '11111111-1111-1111-1111-111111111111', 'employee', 'Lee Leave',   'e4', 'e4@r.test', 'active', true, false, 26000, 'aaaaaaaa-0000-0000-0000-000000000001');

-- org defaults: working_days_per_month = 26, work week Mon-Sat
insert into public.leave_requests (organization_id, employee_id, leave_type_id, start_date, end_date, reason, status)
select organization_id, '00000000-0000-0000-0000-0000000000e4', id, '2026-03-09', '2026-03-12', 'approved leave', 'approved'
from public.leave_types where organization_id = '11111111-1111-1111-1111-111111111111' and name ilike 'annual%' limit 1;

insert into public.public_holidays (organization_id, name, holiday_date)
values ('11111111-1111-1111-1111-111111111111', 'Test Holiday', '2026-03-11');

-- 10 Mar: e1 on time, e2 clocked in late (90 min after start), e3 never clocked in, e4 on approved leave
insert into public.attendance_days (organization_id, employee_id, work_date, status, minutes_late, work_location_id, late_minutes_since_start, first_clock_in_at)
values
  ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000e1', '2026-03-10', 'on_time', 0,  'aaaaaaaa-0000-0000-0000-000000000001', 0,  '2026-03-10 05:00+00'),
  ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000e2', '2026-03-10', 'late',    80, 'aaaaaaaa-0000-0000-0000-000000000001', 90, '2026-03-10 06:30+00');

-- ---------------------------------------------------------------- normal working day
select public.run_day_close('2026-03-10') as r \gset
select t28r.eq('processed all four employees', :'r'::jsonb ->> 'employees_processed', '4');
select t28r.eq('one absent row created (e3)',   :'r'::jsonb ->> 'absent_marked', '1');
select t28r.eq('one on_leave row created (e4)', :'r'::jsonb ->> 'on_leave_marked', '1');

-- 1. leave exemption
select t28r.eq('approved leave: attendance marked on_leave, not absent',
  (select status from public.attendance_days where employee_id = '00000000-0000-0000-0000-0000000000e4' and work_date = '2026-03-10'), 'on_leave');
select t28r.eq('approved leave: no deduction row at all',
  (select count(*) from public.deductions where employee_id = '00000000-0000-0000-0000-0000000000e4')::text, '0');

-- on-time employee untouched
select t28r.eq('on-time employee: no deduction',
  (select count(*) from public.deductions where employee_id = '00000000-0000-0000-0000-0000000000e1')::text, '0');

-- 4. plain absence
select t28r.eq('no clock-in: attendance marked absent',
  (select status from public.attendance_days where employee_id = '00000000-0000-0000-0000-0000000000e3' and work_date = '2026-03-10'), 'absent');
select t28r.eq('absence = one daily-wage deduction (26000 / 26 = 1000)',
  (select count(*) || ':' || max(amount)::text || ':' || max(deduction_type) from public.deductions where employee_id = '00000000-0000-0000-0000-0000000000e3'), '1:1000.00:absent');
select t28r.eq('absence: employee is told, in the unchanged wording',
  (select body from public.notifications where profile_id = '00000000-0000-0000-0000-0000000000e3' and type = 'deduction_applied'),
  'KES 1,000.00 deducted for being absent on 10 Mar 2026.');

-- the late employee keeps a 'late' attendance record whatever the deduction rule says
select t28r.eq('late clock-in stays recorded as late',
  (select status from public.attendance_days where employee_id = '00000000-0000-0000-0000-0000000000e2' and work_date = '2026-03-10'), 'late');

-- 3. FR-NOT-04 summary, to every admin
select t28r.eq('summary sent to both admins',
  (select count(*) from public.notifications where type = 'day_close_summary')::text, '2');
select t28r.eq('summary body counts present/late/absent/on leave',
  (select distinct body from public.notifications where type = 'day_close_summary'),
  '1 on time, 1 late, 1 absent, 1 on leave.');
select t28r.eq('summary title carries the date',
  (select distinct title from public.notifications where type = 'day_close_summary'), 'Attendance summary for 10 Mar 2026');

-- ---------------------------------------------------------------- 2. public holiday
-- e2 clocked in "late" on the holiday (500 minutes after start); e1/e3/e4 never came in.
insert into public.attendance_days (organization_id, employee_id, work_date, status, minutes_late, work_location_id, late_minutes_since_start, first_clock_in_at)
values ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000e2', '2026-03-11', 'late', 490, 'aaaaaaaa-0000-0000-0000-000000000001', 500, '2026-03-11 13:00+00');

select public.run_day_close('2026-03-11') as h \gset
select t28r.eq('holiday: nobody processed', :'h'::jsonb ->> 'employees_processed', '0');
select t28r.eq('holiday: no deduction of any kind, even for the late clock-in',
  (select count(*) from public.deductions where work_date = '2026-03-11')::text, '0');
select t28r.eq('holiday: no absent/on_leave rows invented for the others',
  (select count(*) from public.attendance_days where work_date = '2026-03-11')::text, '1');

-- ---------------------------------------------------------------- non-working day of week
select public.run_day_close('2026-03-15') as s \gset
select t28r.eq('Sunday (outside the work week): nobody processed', :'s'::jsonb ->> 'employees_processed', '0');

-- ---------------------------------------------------------------- re-run safety
select public.run_day_close('2026-03-10');
select t28r.eq('re-run: still exactly one absence row for e3',
  (select count(*) from public.deductions where employee_id = '00000000-0000-0000-0000-0000000000e3')::text, '1');
select t28r.eq('re-run: no second absence notice for e3',
  (select count(*) from public.notifications where profile_id = '00000000-0000-0000-0000-0000000000e3' and type = 'deduction_applied')::text, '1');

do $$ begin raise notice 'ALL PHASE 28A DAY-CLOSE REGRESSION TESTS PASSED'; end $$;
rollback;
