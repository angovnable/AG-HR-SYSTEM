-- supabase/tests/phase28b_holiday_clock_in.test.sql
--
-- Phase 28B tests (plain SQL). Run against a database migrated through 0029:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/phase28b_holiday_clock_in.test.sql
-- One transaction, ROLLED BACK. Never run against production.
--
-- Covers: record_clock_event() on an ordinary late day vs a public holiday, the
-- result fields the clock-in screen reads, clock-out and repeat clock-in on a
-- holiday, the 0029 back-fill statement, day-close still skipping the holiday,
-- and the closed-period snapshot carrying the converted-from-lateness fields.

begin;

create schema t28b;
create function t28b.eq(p_label text, p_actual text, p_expected text) returns void language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'FAIL: % (expected %, got %)', p_label, p_expected, p_actual;
  end if;
  raise notice 'pass: %', p_label;
end $$;
create function t28b.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', ('00000000-0000-0000-0000-0000000000' || p_id), true)
$$;

-- ---------------------------------------------------------------- fixtures
-- 2026-03-10 is a Tuesday (ordinary); 2026-03-11 (Wed) is a declared public holiday.
-- Start 08:00 EAT, grace 10. 06:30Z = 09:30 EAT = 90 raw minutes after start.
insert into auth.users (id, email)
select ('00000000-0000-0000-0000-0000000000' || id)::uuid, email from (values
  ('a1','ann@b.test'),('e1','e1@b.test'),('e2','e2@b.test'),('e5','e5@b.test')
) v(id, email);

insert into public.organizations (id, name) values ('22222222-2222-2222-2222-222222222222', 'Org B');

insert into public.work_locations (id, organization_id, name, latitude, longitude, start_time, grace_period_minutes)
values ('bbbbbbbb-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222', 'HQ', -1.28, 36.82, '08:00', 10);

insert into public.profiles (id, organization_id, role, full_name, username, email, status, profile_completed, must_change_password, base_salary, work_location_id) values
  ('00000000-0000-0000-0000-0000000000a1', '22222222-2222-2222-2222-222222222222', 'org_admin', 'Ann Admin', 'annb', 'ann@b.test', 'active', true, false, null, null),
  ('00000000-0000-0000-0000-0000000000e1', '22222222-2222-2222-2222-222222222222', 'employee', 'Eve Holiday', 'e1b', 'e1@b.test', 'active', true, false, 26000, 'bbbbbbbb-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-0000000000e2', '22222222-2222-2222-2222-222222222222', 'employee', 'Eli Late', 'e2b', 'e2@b.test', 'active', true, false, 26000, 'bbbbbbbb-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-0000000000e5', '22222222-2222-2222-2222-222222222222', 'employee', 'Cap Over', 'e5b', 'e5@b.test', 'active', true, false, 26000, 'bbbbbbbb-0000-0000-0000-000000000001');

insert into public.public_holidays (organization_id, name, holiday_date)
values ('22222222-2222-2222-2222-222222222222', 'Test Holiday', '2026-03-11');

-- ---------------------------------------------------------------- 1. ordinary late day
select t28b.as_user('e2');
select public.record_clock_event('clock_in', '2026-03-10 06:30+00', -1.28, 36.82, 5) as r \gset
select t28b.eq('ordinary day: success', :'r'::jsonb ->> 'success', 'true');
select t28b.eq('ordinary day: stored as late', :'r'::jsonb ->> 'status', 'late');
select t28b.eq('ordinary day: grace-adjusted minutes_late = 80', :'r'::jsonb ->> 'minutes_late', '80');
select t28b.eq('ordinary day: raw minutes returned for the live message = 90', :'r'::jsonb ->> 'late_minutes_since_start', '90');
select t28b.eq('ordinary day: no non-deductible reason', coalesce(:'r'::jsonb ->> 'non_deductible_reason', 'null'), 'null');
select t28b.eq('ordinary day: row has no reason',
  coalesce((select non_deductible_reason from public.attendance_days where employee_id = '00000000-0000-0000-0000-0000000000e2' and work_date = '2026-03-10'), 'null'), 'null');

-- repeat clock-in the same day returns the same decided fields
select public.record_clock_event('clock_in', '2026-03-10 09:00+00', -1.28, 36.82, 5) as r \gset
select t28b.eq('repeat clock-in keeps late status', :'r'::jsonb ->> 'status', 'late');
select t28b.eq('repeat clock-in still returns the raw minutes', :'r'::jsonb ->> 'late_minutes_since_start', '90');

-- ---------------------------------------------------------------- 2. public holiday
select t28b.as_user('e1');
select public.record_clock_event('clock_in', '2026-03-11 06:30+00', -1.28, 36.82, 5) as r \gset
select t28b.eq('holiday: success', :'r'::jsonb ->> 'success', 'true');
select t28b.eq('holiday: NOT stored as late', :'r'::jsonb ->> 'status', 'on_time');
select t28b.eq('holiday: minutes_late = 0', :'r'::jsonb ->> 'minutes_late', '0');
select t28b.eq('holiday: raw minutes = 0', :'r'::jsonb ->> 'late_minutes_since_start', '0');
select t28b.eq('holiday: reason returned for the screen', :'r'::jsonb ->> 'non_deductible_reason', 'public_holiday');
select t28b.eq('holiday: row stored on_time with reason and no minutes',
  (select status || '|' || minutes_late || '|' || late_minutes_since_start || '|' || non_deductible_reason
   from public.attendance_days where employee_id = '00000000-0000-0000-0000-0000000000e1' and work_date = '2026-03-11'),
  'on_time|0|0|public_holiday');

-- repeat clock-in and clock-out on the holiday
select public.record_clock_event('clock_in', '2026-03-11 10:00+00', -1.28, 36.82, 5) as r \gset
select t28b.eq('holiday repeat clock-in keeps the reason', :'r'::jsonb ->> 'non_deductible_reason', 'public_holiday');
select public.record_clock_event('clock_out', '2026-03-11 14:00+00', -1.28, 36.82, 5) as r \gset
select t28b.eq('holiday clock-out succeeds', :'r'::jsonb ->> 'success', 'true');
select t28b.eq('holiday clock-out reports no status and no reason', coalesce(:'r'::jsonb ->> 'status', 'null') || '|' || coalesce(:'r'::jsonb ->> 'non_deductible_reason', 'null'), 'null|null');
select t28b.eq('holiday events are all recorded (in, in, out)',
  (select count(*) from public.attendance_events where employee_id = '00000000-0000-0000-0000-0000000000e1')::text, '3');

-- day-close still ignores the holiday completely
select public.run_day_close('2026-03-11') as r \gset
select t28b.eq('day-close on the holiday writes no deduction for the holiday worker',
  (select count(*) from public.deductions where employee_id = '00000000-0000-0000-0000-0000000000e1')::text, '0');
select t28b.eq('day-close on the holiday writes no deduction at all',
  (select count(*) from public.deductions where organization_id = '22222222-2222-2222-2222-222222222222')::text, '0');

-- ---------------------------------------------------------------- 3. the 0029 back-fill statement
-- A system-written 'late' row on the holiday, as stored before 0029 (and one manual override that must survive).
insert into public.attendance_days (organization_id, employee_id, work_date, status, minutes_late, work_location_id, late_minutes_since_start, first_clock_in_at, is_manual_override)
values
  ('22222222-2222-2222-2222-222222222222', '00000000-0000-0000-0000-0000000000e2', '2026-03-11', 'late', 80, 'bbbbbbbb-0000-0000-0000-000000000001', 90, '2026-03-11 06:30+00', false),
  ('22222222-2222-2222-2222-222222222222', '00000000-0000-0000-0000-0000000000e5', '2026-03-11', 'late', 80, 'bbbbbbbb-0000-0000-0000-000000000001', 90, '2026-03-11 06:30+00', true);

-- identical to section 3 of 0029_holiday_clock_in_and_snapshot_labels.sql
update public.attendance_days a
set non_deductible_reason = public.non_deductible_day_reason(a.employee_id, a.work_date),
    status = case when a.status = 'late' then 'on_time' else a.status end,
    minutes_late = case when a.status = 'late' then 0 else a.minutes_late end,
    late_minutes_since_start = case when a.status = 'late' then 0 else a.late_minutes_since_start end
where a.is_manual_override = false
  and a.first_clock_in_at is not null
  and a.status in ('on_time', 'late')
  and public.non_deductible_day_reason(a.employee_id, a.work_date) is not null;

select t28b.eq('back-fill: old system row on the holiday is no longer late',
  (select status || '|' || minutes_late || '|' || non_deductible_reason from public.attendance_days where employee_id = '00000000-0000-0000-0000-0000000000e2' and work_date = '2026-03-11'),
  'on_time|0|public_holiday');
select t28b.eq('back-fill: manual admin override is left alone',
  (select status || '|' || minutes_late || '|' || coalesce(non_deductible_reason, 'null') from public.attendance_days where employee_id = '00000000-0000-0000-0000-0000000000e5' and work_date = '2026-03-11'),
  'late|80|null');
select t28b.eq('back-fill: ordinary late day untouched',
  (select status || '|' || minutes_late from public.attendance_days where employee_id = '00000000-0000-0000-0000-0000000000e2' and work_date = '2026-03-10'),
  'late|80');

-- ---------------------------------------------------------------- 4. closed-period snapshot carries the converted fields
-- e5 arrives 301 raw minutes after start on the ordinary day -> converted to a 1,000 absence; e2 (90 min) -> 150 lateness.
insert into public.attendance_days (organization_id, employee_id, work_date, status, minutes_late, work_location_id, late_minutes_since_start, first_clock_in_at)
values ('22222222-2222-2222-2222-222222222222', '00000000-0000-0000-0000-0000000000e5', '2026-03-10', 'late', 291, 'bbbbbbbb-0000-0000-0000-000000000001', 301, '2026-03-10 07:01+00');
select public.run_day_close('2026-03-10') as r \gset

select t28b.eq('day-close: e2 lateness row (not converted)',
  (select deduction_type || '|' || amount || '|' || late_minutes || '|' || converted_from_lateness from public.deductions where employee_id = '00000000-0000-0000-0000-0000000000e2'),
  'late|150.00|90|false');
select t28b.eq('day-close: e5 converted absence',
  (select deduction_type || '|' || amount || '|' || late_minutes || '|' || converted_from_lateness from public.deductions where employee_id = '00000000-0000-0000-0000-0000000000e5'),
  'absent|1000.00|301|true');

select t28b.as_user('a1');
select public.close_pay_period('2026-03');

select t28b.eq('snapshot line (e5) says converted from lateness with raw minutes',
  (select (lines -> 0 ->> 'type') || '|' || (lines -> 0 ->> 'converted_from_lateness') || '|' || (lines -> 0 ->> 'late_minutes')
   from public.pay_period_entries where employee_id = '00000000-0000-0000-0000-0000000000e5' and period = '2026-03'),
  'absent|true|301');
select t28b.eq('snapshot line (e2) carries its minutes and converted = false',
  (select (lines -> 0 ->> 'type') || '|' || (lines -> 0 ->> 'converted_from_lateness') || '|' || (lines -> 0 ->> 'late_minutes')
   from public.pay_period_entries where employee_id = '00000000-0000-0000-0000-0000000000e2' and period = '2026-03'),
  'late|false|90');
select t28b.eq('snapshot still keeps the old keys',
  (select (lines -> 0 ->> 'amount') || '|' || (lines -> 0 ->> 'work_date') from public.pay_period_entries where employee_id = '00000000-0000-0000-0000-0000000000e5' and period = '2026-03'),
  '1000.00|2026-03-10');

rollback;
