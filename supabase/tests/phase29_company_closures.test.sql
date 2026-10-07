-- supabase/tests/phase29_company_closures.test.sql
--
-- Phase 29 tests (plain SQL). Run against a database migrated through 0030:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/phase29_company_closures.test.sql
-- One transaction, ROLLED BACK. Never run against production.
--
-- Covers the guide's exit criteria for Phase 29:
--   * the 23 Dec 2025 - 1 Jan 2026 worked example (Mon-Sat work week, holidays
--     25 Dec, 26 Dec, 1 Jan): 6 days charged, 15 of 21 remaining
--   * mid-year hire only charged from their start date; exempt staff not charged
--   * a leave request overlapping the closure is not charged twice
--   * a short balance goes negative, blocks further Annual requests, and is
--     counted in the save facts
--   * day-close skips closure days for non-exempt staff only, and still honours
--     the holiday skip; exempt staff keep normal rules
--   * editing / deleting restores balances, notifies, and is audited; a started
--     closure needs a reason; overlaps are refused
--   * RLS: other organisations cannot see it, employees cannot write it

begin;

create schema t29;
grant usage on schema t29 to authenticated;
create function t29.eq(p_label text, p_actual text, p_expected text) returns void language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'FAIL: % (expected %, got %)', p_label, p_expected, p_actual;
  end if;
  raise notice 'pass: %', p_label;
end $$;
create function t29.eq(p_label text, p_actual boolean, p_expected text) returns void language sql as $$
  select t29.eq(p_label, p_actual::text, p_expected)
$$;
create function t29.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', ('00000000-0000-0000-0000-0000000000' || p_id), true)
$$;
-- Runs p_sql and requires it to raise an error containing p_expected.
create function t29.raises(p_label text, p_sql text, p_expected text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if position(p_expected in sqlerrm) = 0 then
      raise exception 'FAIL: % (error was "%", expected it to contain "%")', p_label, sqlerrm, p_expected;
    end if;
    raise notice 'pass: %', p_label;
    return;
  end;
  raise exception 'FAIL: % (no error raised)', p_label;
end $$;
-- Annual balance figure for an employee and year.
create function t29.annual(p_emp text, p_year int, p_col text) returns text language plpgsql as $$
declare v text;
begin
  execute format('select trim_scale(%I)::text from public.leave_balances($1, $2) where leave_type_key = ''annual''', p_col)
    into v using p_year, ('00000000-0000-0000-0000-0000000000' || p_emp)::uuid;
  return v;
end $$;

-- ---------------------------------------------------------------- fixtures
-- Dec 2025: 22 Mon, 23 Tue, 24 Wed, 25 Thu (holiday), 26 Fri (holiday), 27 Sat, 28 Sun,
-- 29 Mon, 30 Tue, 31 Wed; 1 Jan 2026 Thu (holiday). Work week Mon-Sat (default).
-- Charged for a full-year employee: 23, 24, 27, 29, 30, 31 = 6 days.
insert into auth.users (id, email)
select ('00000000-0000-0000-0000-0000000000' || id)::uuid, email from (values
  ('a1','ann@x.test'),('e1','e1@x.test'),('e2','e2@x.test'),('e3','e3@x.test'),('e4','e4@x.test'),
  ('b1','bob@y.test'),('f1','f1@y.test')
) v(id, email);

insert into public.organizations (id, name) values
  ('11111111-1111-1111-1111-111111111111', 'Org X'),
  ('22222222-2222-2222-2222-222222222222', 'Org Y');

insert into public.work_locations (id, organization_id, name, latitude, longitude, start_time, grace_period_minutes) values
  ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'HQ', -1.28, 36.82, '08:00', 10),
  ('bbbbbbbb-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222', 'HQ', -1.28, 36.82, '08:00', 10);

insert into public.profiles (id, organization_id, role, full_name, username, email, status, profile_completed, must_change_password, base_salary, work_location_id, contract_start_date) values
  ('00000000-0000-0000-0000-0000000000a1', '11111111-1111-1111-1111-111111111111', 'org_admin', 'Ann Admin',  'annx', 'ann@x.test', 'active', true, false, null,  null, null),
  ('00000000-0000-0000-0000-0000000000e1', '11111111-1111-1111-1111-111111111111', 'employee',  'Jane Full',  'e1x',  'e1@x.test', 'active', true, false, 26000, 'aaaaaaaa-0000-0000-0000-000000000001', null),
  ('00000000-0000-0000-0000-0000000000e2', '11111111-1111-1111-1111-111111111111', 'employee',  'Gus Guard',  'e2x',  'e2@x.test', 'active', true, false, 26000, 'aaaaaaaa-0000-0000-0000-000000000001', null),
  ('00000000-0000-0000-0000-0000000000e3', '11111111-1111-1111-1111-111111111111', 'employee',  'Nia NewHire','e3x',  'e3@x.test', 'active', true, false, 26000, 'aaaaaaaa-0000-0000-0000-000000000001', '2025-12-29'),
  ('00000000-0000-0000-0000-0000000000e4', '11111111-1111-1111-1111-111111111111', 'employee',  'Leo Leave',  'e4x',  'e4@x.test', 'active', true, false, 26000, 'aaaaaaaa-0000-0000-0000-000000000001', null),
  ('00000000-0000-0000-0000-0000000000b1', '22222222-2222-2222-2222-222222222222', 'org_admin', 'Bob Admin',  'boby', 'bob@y.test', 'active', true, false, null,  null, null),
  ('00000000-0000-0000-0000-0000000000f1', '22222222-2222-2222-2222-222222222222', 'employee',  'Fay Other',  'f1y',  'f1@y.test', 'active', true, false, 26000, 'bbbbbbbb-0000-0000-0000-000000000001', null);

insert into public.public_holidays (organization_id, name, holiday_date) values
  ('11111111-1111-1111-1111-111111111111', 'Christmas Day', '2025-12-25'),
  ('11111111-1111-1111-1111-111111111111', 'Boxing Day',    '2025-12-26'),
  ('11111111-1111-1111-1111-111111111111', 'New Year',      '2026-01-01');

-- Before any closure: nothing is charged.
select t29.eq('before a closure: Annual closure_days = 0', t29.annual('e1', 2025, 'closure_days'), '0');
select t29.eq('before a closure: Annual remaining = 21',  t29.annual('e1', 2025, 'remaining'), '21');

-- ---------------------------------------------------------------- creating the closure
select t29.as_user('a1');

-- the closure has started (it is in the past), so a reason is mandatory
select t29.raises('a started closure needs a reason',
  $q$select public.create_company_closure('Year-end', '2025-12-23', '2026-01-01', array['00000000-0000-0000-0000-0000000000e2']::uuid[], null)$q$,
  'a reason is required');

-- Leo has an approved annual request 22-24 Dec, made before the closure exists:
-- 3 working days at the time.
insert into public.leave_requests (organization_id, employee_id, leave_type_id, start_date, end_date, reason, status)
select '11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000e4', lt.id,
       '2025-12-22', '2025-12-24', 'Family', 'approved'
from public.leave_types lt
where lt.organization_id = '11111111-1111-1111-1111-111111111111' and lt.type_key = 'annual';
select t29.eq('request made before the closure counted 3 days', (select days_requested::text from public.leave_requests where employee_id = '00000000-0000-0000-0000-0000000000e4'), '3.0');

select public.create_company_closure('Year-end', '2025-12-23', '2026-01-01',
  array['00000000-0000-0000-0000-0000000000e2']::uuid[], 'Office shut for the holidays') as c \gset
select t29.eq('create: returns the closure id', (:'c'::jsonb ->> 'id') is not null, 'true');
select (:'c'::jsonb ->> 'id') as cid \gset

-- ---------------------------------------------------------------- the worked example
select t29.eq('example: Jane is charged 6 days in 2025', t29.annual('e1', 2025, 'closure_days'), '6');
select t29.eq('example: Jane has 15 of 21 days left',    t29.annual('e1', 2025, 'remaining'), '15');
select t29.eq('example: the charged dates are 23, 24, 27, 29, 30, 31 Dec',
  (select string_agg(to_char(charge_date, 'DD'), ',' order by charge_date)
   from public.closure_charge_dates('2025-01-01', '2026-12-31', '00000000-0000-0000-0000-0000000000e1')),
  '23,24,27,29,30,31');
select t29.eq('example: nothing charged in 2026 (1 Jan is a holiday)', t29.annual('e1', 2026, 'closure_days'), '0');
select t29.eq('example: 2026 balance untouched', t29.annual('e1', 2026, 'remaining'), '21');

-- only Annual is charged
select t29.eq('Sick is untouched',
  (select trim_scale(remaining)::text from public.leave_balances(2025, '00000000-0000-0000-0000-0000000000e1') where leave_type_key = 'sick'), '14');
select t29.eq('Emergency is untouched',
  (select trim_scale(remaining)::text from public.leave_balances(2025, '00000000-0000-0000-0000-0000000000e1') where leave_type_key = 'emergency'), '5');

-- exempt staff are not charged
select t29.eq('exempt employee: closure_days = 0', t29.annual('e2', 2025, 'closure_days'), '0');
select t29.eq('exempt employee: remaining = 21',   t29.annual('e2', 2025, 'remaining'), '21');

-- mid-year hire: only days on/after the start date (29, 30, 31 Dec)
select t29.eq('new hire: charged only from 29 Dec = 3 days', t29.annual('e3', 2025, 'closure_days'), '3');
select t29.eq('new hire: prorated allowance is 0, so the balance is -3', t29.annual('e3', 2025, 'remaining'), '-3');

-- ---------------------------------------------------------------- no double charge
-- Leo's approved 22-24 Dec request now counts only 22 Dec (23 and 24 are closure days).
select t29.eq('overlapping leave: counted once, 1 leave day + 6 closure days',
  t29.annual('e4', 2025, 'approved') || '+' || t29.annual('e4', 2025, 'closure_days'), '1+6');
select t29.eq('overlapping leave: Leo has 21 - 1 - 6 = 14 left', t29.annual('e4', 2025, 'remaining'), '14');
-- and a NEW request over closure days stores only the days that are not closure days
insert into public.leave_requests (organization_id, employee_id, leave_type_id, start_date, end_date, reason, status)
select '11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000e1', lt.id,
       '2025-12-22', '2025-12-24', 'Trip', 'pending'
from public.leave_types lt
where lt.organization_id = '11111111-1111-1111-1111-111111111111' and lt.type_key = 'annual';
select t29.eq('new request over the closure: days_requested = 1 (only 22 Dec)',
  (select days_requested::text from public.leave_requests where employee_id = '00000000-0000-0000-0000-0000000000e1'), '1.0');
select t29.eq('Jane: 21 - 1 pending - 6 closure = 14', t29.annual('e1', 2025, 'remaining'), '14');
delete from public.leave_requests where employee_id = '00000000-0000-0000-0000-0000000000e1';

-- ---------------------------------------------------------------- shortfall
select t29.eq('save facts: one employee (the new hire) is short', (:'c'::jsonb ->> 'shortfall_employees'), '1');
select t29.raises('a short balance blocks further Annual requests',
  $q$insert into public.leave_requests (organization_id, employee_id, leave_type_id, start_date, end_date, reason)
     select '11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000e3', lt.id, '2025-12-22', '2025-12-22', 'Day off'
     from public.leave_types lt
     where lt.organization_id = '11111111-1111-1111-1111-111111111111' and lt.type_key = 'annual'$q$,
  'Not enough Annual leave');
-- ...until the admin adds a recorded adjustment (the existing Phase 25 path)
select public.add_leave_adjustment('00000000-0000-0000-0000-0000000000e3',
  (select id from public.leave_types where organization_id = '11111111-1111-1111-1111-111111111111' and type_key = 'annual'),
  2025, 3, 'Closure shortfall: granted');
select t29.eq('adjustment of +3 clears the shortfall', t29.annual('e3', 2025, 'remaining'), '0');
select t29.eq('the adjustment is audited',
  (select count(*) from public.audit_log where action = 'leave_adjustment_added')::text, '1');

-- ---------------------------------------------------------------- notifications and audit
select t29.eq('Jane is notified, with dates, days charged and the new balance',
  (select body from public.notifications where profile_id = '00000000-0000-0000-0000-0000000000e1' and type = 'company_closure'),
  'The company will be closed from 23 Dec 2025 to 01 Jan 2026 (Year-end). 6 days of annual leave are charged for it. You have 15 days of annual leave left.');
select t29.eq('the exempt employee is not notified',
  (select count(*) from public.notifications where profile_id = '00000000-0000-0000-0000-0000000000e2' and type = 'company_closure')::text, '0');
select t29.eq('the new hire is told about the shortfall rather than a negative number',
  (select body like '%short by 3 days%' from public.notifications where profile_id = '00000000-0000-0000-0000-0000000000e3' and type = 'company_closure')::text, 'true');
select t29.eq('the other organisation is not notified',
  (select count(*) from public.notifications where profile_id = '00000000-0000-0000-0000-0000000000f1' and type = 'company_closure')::text, '0');
select t29.eq('creation is audited with the reason',
  (select reason from public.audit_log where action = 'company_closure_created'), 'Office shut for the holidays');

-- ---------------------------------------------------------------- non-deductible day rule
select t29.eq('closure day, ordinary employee',
  coalesce(public.non_deductible_day_reason('00000000-0000-0000-0000-0000000000e1', '2025-12-23'), 'null'), 'closure_day');
select t29.eq('closure day, exempt employee: normal rules',
  coalesce(public.non_deductible_day_reason('00000000-0000-0000-0000-0000000000e2', '2025-12-23'), 'null'), 'null');
select t29.eq('a holiday inside the closure is still reported as a public holiday',
  coalesce(public.non_deductible_day_reason('00000000-0000-0000-0000-0000000000e1', '2025-12-25'), 'null'), 'public_holiday');
select t29.eq('the day before the closure is an ordinary day',
  coalesce(public.non_deductible_day_reason('00000000-0000-0000-0000-0000000000e1', '2025-12-22'), 'null'), 'null');
select t29.eq('the new hire is also off on closure days before their start date',
  coalesce(public.non_deductible_day_reason('00000000-0000-0000-0000-0000000000e3', '2025-12-23'), 'null'), 'closure_day');

-- ---------------------------------------------------------------- day-close
-- 23 Dec 2025 is a Tuesday closure day. Nobody clocked in anywhere.
select public.run_day_close('2025-12-23') as d \gset
-- (Org Y's employee Fay is processed too: the closure belongs to Org X only.)
select t29.eq('closure day: only the exempt guard (Org X) and Org Y''s Fay are processed', :'d'::jsonb ->> 'employees_processed', '2');
select t29.eq('closure day: nobody else in Org X got an attendance row',
  (select count(*) from public.attendance_days where work_date = '2025-12-23' and organization_id = '11111111-1111-1111-1111-111111111111')::text, '1');
select t29.eq('closure day: the guard is marked absent (normal rules)',
  (select status from public.attendance_days where employee_id = '00000000-0000-0000-0000-0000000000e2' and work_date = '2025-12-23'), 'absent');
select t29.eq('closure day: exactly one Org X deduction, and it is the guard''s',
  (select count(*) || ':' || min(employee_id::text) from public.deductions
   where work_date = '2025-12-23' and organization_id = '11111111-1111-1111-1111-111111111111'),
  '1:00000000-0000-0000-0000-0000000000e2');
select t29.eq('closure day: Org Y is unaffected and charged normally',
  (select count(*) from public.deductions where work_date = '2025-12-23' and organization_id = '22222222-2222-2222-2222-222222222222')::text, '1');

-- the day before the closure still behaves normally
select public.run_day_close('2025-12-22') as d0 \gset
select t29.eq('ordinary day: all four Org X employees (Leo on leave) and Org Y''s Fay are processed',
  :'d0'::jsonb ->> 'employees_processed', '5');
select t29.eq('ordinary day: leave exemption survives (Leo marked on_leave)',
  (select status from public.attendance_days where employee_id = '00000000-0000-0000-0000-0000000000e4' and work_date = '2025-12-22'), 'on_leave');
-- a holiday inside the closure: skipped as before
select public.run_day_close('2025-12-25') as d5 \gset
select t29.eq('holiday inside the closure: nobody in Org X processed',
  (select count(*) from public.attendance_days where work_date = '2025-12-25' and organization_id = '11111111-1111-1111-1111-111111111111')::text, '0');

-- ---------------------------------------------------------------- editing
select t29.raises('editing a started closure needs a reason',
  format($q$select public.update_company_closure(%L, 'Year-end', '2025-12-23', '2026-01-01', array[]::uuid[], '  ')$q$, :'cid'),
  'a reason is required');

-- make Jane exempt too: her charge disappears, and she is told so
select public.update_company_closure(:'cid'::uuid, 'Year-end', '2025-12-23', '2026-01-01',
  array['00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-0000000000e1']::uuid[],
  'Jane covers reception') as u \gset
select t29.eq('edit: Jane is no longer charged', t29.annual('e1', 2025, 'closure_days'), '0');
select t29.eq('edit: Jane is back to 21', t29.annual('e1', 2025, 'remaining'), '21');
select t29.eq('edit: Jane is notified that it no longer affects her',
  (select body like '%no longer affects your annual leave%' from public.notifications
   where profile_id = '00000000-0000-0000-0000-0000000000e1' and title = 'Company closure updated')::text, 'true');
select t29.eq('edit: Leo (unchanged) is not notified again',
  (select count(*) from public.notifications where profile_id = '00000000-0000-0000-0000-0000000000e4' and title = 'Company closure updated')::text, '0');
select t29.eq('edit is audited with before/after and the reason',
  (select reason || ':' || (metadata -> 'previous' ->> 'exempt_employees') || '->' || (metadata ->> 'exempt_employees')
   from public.audit_log where action = 'company_closure_updated'), 'Jane covers reception:1->2');

-- shorten the closure: Leo is charged 23, 24, 27 only
select public.update_company_closure(:'cid'::uuid, 'Year-end', '2025-12-23', '2025-12-27',
  array['00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-0000000000e1']::uuid[], 'Reopening early') as u2 \gset
select t29.eq('shortened: Leo is charged 3 days', t29.annual('e4', 2025, 'closure_days'), '3');
select t29.eq('shortened: Leo''s update notice states the old and new charge',
  (select body like '%3 days of annual leave are now charged for it (was 6 days)%' from public.notifications
   where profile_id = '00000000-0000-0000-0000-0000000000e4' and title = 'Company closure updated')::text, 'true');

-- ---------------------------------------------------------------- overlap and the length guard
select t29.raises('overlapping closures are refused',
  $q$select public.create_company_closure('Clash', '2025-12-26', '2025-12-30', array[]::uuid[], 'x')$q$,
  'overlap the closure');
select t29.raises('end before start is refused',
  $q$select public.create_company_closure('Backwards', '2030-03-05', '2030-03-01', array[]::uuid[], null)$q$,
  'end date cannot be before');
select t29.raises('an absurdly long closure is refused',
  $q$select public.create_company_closure('Forever', '2030-01-01', '2031-12-31', array[]::uuid[], null)$q$,
  'at most 121 days');
select t29.raises('exempting someone from another organisation is refused',
  $q$select public.create_company_closure('Bad exempt', '2030-03-01', '2030-03-02', array['00000000-0000-0000-0000-0000000000f1']::uuid[], null)$q$,
  'must belong to your organisation');

-- a future closure needs no reason (it has not started)
select public.create_company_closure('Spring break', '2030-04-01', '2030-04-03', array[]::uuid[], null) as f \gset
select t29.eq('a future closure is created without a reason', (:'f'::jsonb ->> 'id') is not null, 'true');
select t29.eq('...and charges Mon-Wed 1-3 Apr 2030 = 3 days', t29.annual('e1', 2030, 'closure_days'), '3');

-- ---------------------------------------------------------------- deleting restores
select (:'f'::jsonb ->> 'id') as fid \gset
select public.delete_company_closure(:'fid'::uuid, null) as dd \gset
select t29.eq('delete: balance restored', t29.annual('e1', 2030, 'closure_days'), '0');
select t29.eq('delete: employees were told it was cancelled',
  (select count(*) from public.notifications where profile_id = '00000000-0000-0000-0000-0000000000e1' and title = 'Company closure cancelled')::text, '1');
select t29.eq('delete is audited',
  (select count(*) from public.audit_log where action = 'company_closure_deleted')::text, '1');
select t29.raises('deleting a started closure needs a reason',
  format($q$select public.delete_company_closure(%L, null)$q$, :'cid'), 'a reason is required');

-- ---------------------------------------------------------------- access control
select t29.as_user('e1');
select t29.raises('an employee cannot create a closure',
  $q$select public.create_company_closure('Nope', '2030-05-01', '2030-05-02', array[]::uuid[], null)$q$,
  'Only an administrator');
set local role authenticated;
select t29.eq('an employee can read their own organisation''s closure', (select count(*) from public.company_closures)::text, '1');
select t29.raises('an employee cannot write a closure directly',
  $q$insert into public.company_closures (organization_id, name, start_date, end_date) values ('11111111-1111-1111-1111-111111111111', 'x', '2030-06-01', '2030-06-02')$q$,
  'row-level security');
do $d$
declare n integer;
begin
  delete from public.company_closures;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: an employee deleted % closure(s) directly', n; end if;
  update public.company_closures set name = 'hacked';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: an employee edited % closure(s) directly', n; end if;
  raise notice 'pass: an employee can neither delete nor edit a closure directly (0 rows)';
end $d$;
select t29.eq('an employee sees only their own exemption rows',
  (select count(*) from public.closure_exemptions)::text, '1');
reset role;

select t29.as_user('f1');
set local role authenticated;
select t29.eq('another organisation cannot see the closure', (select count(*) from public.company_closures)::text, '0');
select t29.eq('another organisation cannot see exemptions', (select count(*) from public.closure_exemptions)::text, '0');
select t29.eq('closure_charge_dates leaks nothing across organisations',
  (select count(*) from public.closure_charge_dates('2025-01-01', '2026-12-31', '00000000-0000-0000-0000-0000000000e1'))::text, '0');
reset role;

select t29.as_user('b1');
select t29.raises('another organisation''s admin cannot edit it',
  format($q$select public.update_company_closure(%L, 'Hijack', '2025-12-23', '2025-12-24', array[]::uuid[], 'x')$q$, :'cid'), 'Closure not found');
select t29.raises('another organisation''s admin cannot delete it',
  format($q$select public.delete_company_closure(%L, 'x')$q$, :'cid'), 'Closure not found');
select t29.eq('the other organisation''s employee is never charged', t29.annual('f1', 2025, 'closure_days'), '0');

do $$ begin raise notice 'ALL PHASE 29 TESTS PASSED'; end $$;
rollback;
