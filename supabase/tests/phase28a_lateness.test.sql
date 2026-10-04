-- supabase/tests/phase28a_lateness.test.sql
--
-- Phase 28A exit-criteria tests (plain SQL). Run against a database migrated through 0028:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/phase28a_lateness.test.sql
-- One transaction, ROLLED BACK. Never run against production.
-- The day-close regression pins live in phase28a_day_close_regression.test.sql.
--
-- Mirrored 1:1 by src/lib/payroll/deductions.test.ts — same table, same cap example.

begin;

create schema t28;
create function t28.eq(p_label text, p_actual text, p_expected text) returns void language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'FAIL: % (expected %, got %)', p_label, p_expected, p_actual;
  end if;
  raise notice 'pass: %', p_label;
end $$;
create function t28.fails(p_label text, p_sql text, p_fragment text default null) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if p_fragment is not null and position(lower(p_fragment) in lower(sqlerrm)) = 0 then
      raise exception 'FAIL: % (raised "%" but expected it to mention "%")', p_label, sqlerrm, p_fragment;
    end if;
    raise notice 'pass: % (%)', p_label, left(sqlerrm, 70);
    return;
  end;
  raise exception 'FAIL: % (statement succeeded but should have been rejected)', p_label;
end $$;
-- charge for N minutes with the given rule; returns 'charge|lateness|converted'
create function t28.charge(p_min int, p_block int, p_amount numeric, p_wage numeric default null) returns text language sql as $$
  select trim_scale(charge_amount)::text || '|' || trim_scale(lateness_amount)::text || '|' || converted::text
  from public.calc_lateness_charge(p_min, p_block, p_amount, p_wage)
$$;

-- ===================================================== A. the formula table (50 KES per 30 min)
select t28.eq('10 min = 50',  t28.charge(10, 30, 50), '50|50|false');
select t28.eq('30 min = 50',  t28.charge(30, 30, 50), '50|50|false');
select t28.eq('31 min = 52',  t28.charge(31, 30, 50), '52|52|false');
select t28.eq('45 min = 75',  t28.charge(45, 30, 50), '75|75|false');
select t28.eq('60 min = 100', t28.charge(60, 30, 50), '100|100|false');
select t28.eq('90 min = 150', t28.charge(90, 30, 50), '150|150|false');
select t28.eq('1 min is still the flat first block', t28.charge(1, 30, 50), '50|50|false');
select t28.eq('0 minutes = nothing (not late)', t28.charge(0, 30, 50), '0|0|false');
select t28.eq('negative minutes = nothing', t28.charge(-5, 30, 50), '0|0|false');

-- other settings: rate is derived, not stored. 40 per 20 min = 2/min
select t28.eq('custom rule 20/40: 20 min = 40', t28.charge(20, 20, 40), '40|40|false');
select t28.eq('custom rule 20/40: 21 min = 42', t28.charge(21, 20, 40), '42|42|false');
select t28.eq('custom rule 20/40: 40 min = 80', t28.charge(40, 20, 40), '80|80|false');
select t28.eq('rounds to the nearest shilling: 46 min at 100 per 45 = 102', t28.charge(46, 45, 100), '102|102|false');
select t28.eq('rounds .5 up: 3 min at 50 per 2 min block... 3*50/2 = 75', t28.charge(3, 2, 50), '75|75|false');
select t28.eq('rounds .5 up: 5 min at 1 per 2 = 2.5 -> 3', t28.charge(5, 2, 1), '3|3|false');

-- ===================================================== B. the daily cap (salary 26,000 / 26 days = 1,000)
select t28.eq('cap: 300 min = KES 500 lateness, not converted', t28.charge(300, 30, 50, 1000), '500|500|false');
select t28.eq('cap: 301 min exceeds half a day -> KES 1,000 absence (lateness would have been 502)', t28.charge(301, 30, 50, 1000), '1000|502|true');
select t28.eq('cap: exactly half a day is NOT converted (strictly more than half)', t28.charge(300, 30, 50, 1000), '500|500|false');

-- ===================================================== C. very low salary: even the first block exceeds half a day
select t28.eq('low salary, daily wage 60: 1 min -> flat 50 > 30 -> converted, charge 60', t28.charge(1, 30, 50, 60), '60|50|true');
select t28.eq('low salary, daily wage 99: 50 > 49.5 -> converted', t28.charge(10, 30, 50, 99), '99|50|true');
select t28.eq('low salary, daily wage 100: 50 = half -> not converted', t28.charge(10, 30, 50, 100), '50|50|false');
select t28.eq('zero daily wage: converted, charges 0', t28.charge(10, 30, 50, 0), '0|50|true');
select t28.eq('no daily wage supplied = no cap', t28.charge(10000, 30, 50, null), '16667|16667|false');
select t28.fails('block length must be positive', $q$select * from public.calc_lateness_charge(10, 0, 50, 1000)$q$, 'first-block length');
select t28.fails('block amount must not be negative', $q$select * from public.calc_lateness_charge(10, 30, -1, 1000)$q$, 'first-block amount');

-- ===================================================== D. schema: defaults, constraints, types
insert into auth.users (id, email)
select ('00000000-0000-0000-0000-0000000000' || id)::uuid, email from (values
  ('a1','ann@l.test'),('a2','hal@l.test'),
  ('f1','f1@l.test'),('f2','f2@l.test'),('f3','f3@l.test'),('f4','f4@l.test'),('f5','f5@l.test'),
  ('f6','f6@l.test'),('f7','f7@l.test'),('f8','f8@l.test'),('f9','f9@l.test')
) v(id, email);

insert into public.organizations (id, name) values ('11111111-1111-1111-1111-111111111111', 'Org L');
insert into public.work_locations (id, organization_id, name, latitude, longitude, start_time, grace_period_minutes)
values ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'HQ', -1.28, 36.82, '08:00', 10);

insert into public.profiles (id, organization_id, role, full_name, username, email, status, profile_completed, must_change_password, base_salary, work_location_id) values
  ('00000000-0000-0000-0000-0000000000a1', '11111111-1111-1111-1111-111111111111', 'org_admin', 'Ann Admin', 'ann', 'ann@l.test', 'active', true, false, null, null),
  ('00000000-0000-0000-0000-0000000000a2', '11111111-1111-1111-1111-111111111111', 'hr_admin',  'Hal HR',    'hal', 'hal@l.test', 'active', true, false, null, null),
  ('00000000-0000-0000-0000-0000000000f1', '11111111-1111-1111-1111-111111111111', 'employee', 'Fay Grace',    'f1', 'f1@l.test', 'active', true, false, 26000, 'aaaaaaaa-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-0000000000f2', '11111111-1111-1111-1111-111111111111', 'employee', 'Jane Wanjiru', 'f2', 'f2@l.test', 'active', true, false, 26000, 'aaaaaaaa-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-0000000000f3', '11111111-1111-1111-1111-111111111111', 'employee', 'Tom Thirty1',  'f3', 'f3@l.test', 'active', true, false, 26000, 'aaaaaaaa-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-0000000000f4', '11111111-1111-1111-1111-111111111111', 'employee', 'Cap Over',     'f4', 'f4@l.test', 'active', true, false, 26000, 'aaaaaaaa-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-0000000000f5', '11111111-1111-1111-1111-111111111111', 'employee', 'Low Pay',      'f5', 'f5@l.test', 'active', true, false, 2500,  'aaaaaaaa-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-0000000000f6', '11111111-1111-1111-1111-111111111111', 'employee', 'Override Only', 'f6', 'f6@l.test', 'active', true, false, 26000, 'aaaaaaaa-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-0000000000f7', '11111111-1111-1111-1111-111111111111', 'employee', 'Cap Edge',      'f7', 'f7@l.test', 'active', true, false, 26000, 'aaaaaaaa-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-0000000000f8', '11111111-1111-1111-1111-111111111111', 'employee', 'Old Row',       'f8', 'f8@l.test', 'active', true, false, 26000, 'aaaaaaaa-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-0000000000f9', '11111111-1111-1111-1111-111111111111', 'employee', 'Closed Month',  'f9', 'f9@l.test', 'active', true, false, 26000, 'aaaaaaaa-0000-0000-0000-000000000001');

select t28.eq('new org defaults: first block = 30 min / KES 50',
  (select late_first_block_minutes || '/' || trim_scale(late_first_block_amount_kes) from public.organization_settings where organization_id = '11111111-1111-1111-1111-111111111111'), '30/50');
select t28.fails('block length 0 is rejected', $q$update public.organization_settings set late_first_block_minutes = 0$q$);
select t28.fails('negative block amount is rejected', $q$update public.organization_settings set late_first_block_amount_kes = -1$q$);
select t28.fails('a converted row must be typed absent',
  $q$insert into public.deductions (organization_id, employee_id, work_date, deduction_type, amount, late_minutes, rule_block_minutes, rule_block_amount_kes, converted_from_lateness)
     values ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000f1','2026-01-05','late',100,300,30,50,true)$q$, 'deductions_converted_is_absent');
select t28.fails('rule snapshot is all-or-nothing',
  $q$insert into public.deductions (organization_id, employee_id, work_date, deduction_type, amount, late_minutes)
     values ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000f1','2026-01-06','late',100,40)$q$, 'deductions_lateness_rule_complete');

-- notification type constraint: every earlier type still works + the new one; junk still rejected
do $$
declare t text;
begin
  foreach t in array array['deduction_applied','leave_reviewed','leave_pending','day_close_summary','document_expiring','contract_expiring','new_message','pay_period_blocked','bonus_awarded','bonus_reversed','deduction_reversed','pay_summary','payslip_ready','lateness_deduction_admin']
  loop
    insert into public.notifications (organization_id, profile_id, type, title, body)
    values ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000a1', t, 'x', 'x');
  end loop;
  delete from public.notifications;
  raise notice 'pass: all 13 earlier notification types + lateness_deduction_admin are accepted';
end $$;
select t28.fails('an unknown notification type is still rejected',
  $q$insert into public.notifications (organization_id, profile_id, type, title, body) values ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000a1','nonsense','x','x')$q$, 'notifications_type_check');

-- ===================================================== E. shared non-deductible-day helper
insert into public.public_holidays (organization_id, name, holiday_date)
values ('11111111-1111-1111-1111-111111111111', 'Test Holiday', '2026-03-11');
select t28.eq('helper: holiday -> public_holiday',
  public.non_deductible_day_reason('00000000-0000-0000-0000-0000000000f2', '2026-03-11'), 'public_holiday');
select t28.eq('helper: boolean wrapper true on a holiday',
  public.is_non_deductible_day('00000000-0000-0000-0000-0000000000f2', '2026-03-11')::text, 'true');
select t28.eq('helper: ordinary day -> not excluded',
  public.is_non_deductible_day('00000000-0000-0000-0000-0000000000f2', '2026-03-10')::text, 'false');
select t28.eq('helper: ordinary day -> NULL reason',
  coalesce(public.non_deductible_day_reason('00000000-0000-0000-0000-0000000000f2', '2026-03-10'), 'NULL'), 'NULL');
select t28.eq('helper: unknown employee -> not excluded',
  public.is_non_deductible_day('00000000-0000-0000-0000-00000000dead', '2026-03-11')::text, 'false');
select t28.eq('helper is not callable by signed-in users (service_role / definer functions only)',
  (has_function_privilege('authenticated', 'public.is_non_deductible_day(uuid,date)', 'execute')
   or has_function_privilege('anon', 'public.non_deductible_day_reason(uuid,date)', 'execute'))::text, 'false');

-- ===================================================== F. day-close end to end (default rule 30 min / KES 50; salary 26,000 -> daily wage 1,000)
-- 2026-03-10 is a Tuesday. All attendance rows are written the way record_clock_event() writes them.
insert into public.attendance_days (organization_id, employee_id, work_date, status, minutes_late, work_location_id, late_minutes_since_start, first_clock_in_at)
select '11111111-1111-1111-1111-111111111111', ('00000000-0000-0000-0000-0000000000' || e)::uuid, '2026-03-10', s, greatest(raw - 10, 0), 'aaaaaaaa-0000-0000-0000-000000000001', raw, '2026-03-10 05:00+00'
from (values
  ('f1', 'on_time', 10),    -- 10 min after start with a 10 min grace = on time: no deduction, no notice
  ('f2', 'late',    45),    -- 75
  ('f3', 'late',    31),    -- 52
  ('f4', 'late',    301),   -- > half a day -> KES 1,000 absence
  ('f5', 'late',    20),    -- daily wage 96.15; first block 50 > 48.08 -> converted, 96.15
  ('f7', 'late',    300)    -- exactly half a day: 500, not converted
) v(e, s, raw);
-- admin override to 'late' with no raw minutes on record
insert into public.attendance_days (organization_id, employee_id, work_date, status, minutes_late, work_location_id, is_manual_override, override_reason)
values ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000f6', '2026-03-10', 'late', 0, 'aaaaaaaa-0000-0000-0000-000000000001', true, 'gps glitch');
-- a pre-Phase-28 style 'late' row (amount 0, hours_late 0) already exists for f8 and f9 doesn't come in today
insert into public.attendance_days (organization_id, employee_id, work_date, status, minutes_late, work_location_id, late_minutes_since_start)
values ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000f8', '2026-03-10', 'late', 390, 'aaaaaaaa-0000-0000-0000-000000000001', 400);
insert into public.deductions (organization_id, employee_id, work_date, deduction_type, amount, hours_late)
values ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000f8', '2026-03-10', 'late', 0, 0);
delete from public.notifications;   -- the legacy row above would (rightly) not notify; start counting from a clean slate
-- f9: on leave is covered by the regression file; here f9 simply has no row and no leave -> plain absence
select public.run_day_close('2026-03-10') as r \gset

select t28.eq('result: 5 lateness rows written (f2, f3, f4, f5, f7)', :'r'::jsonb ->> 'late_deductions_recorded', '5');
select t28.eq('result: 2 converted to absence (f4, f5)', :'r'::jsonb ->> 'late_converted_to_absence', '2');

create function t28.row_of(p_emp text, p_date date default '2026-03-10') returns text language sql as $$
  select coalesce(string_agg(deduction_type || '|' || trim_scale(amount)::text || '|' || coalesce(late_minutes::text,'-') || '|' ||
         coalesce(rule_block_minutes::text,'-') || '|' || coalesce(trim_scale(rule_block_amount_kes)::text,'-') || '|' || converted_from_lateness::text || '|' || coalesce(hours_late::text,'-'), ' ; '), 'none')
  from public.deductions where employee_id = ('00000000-0000-0000-0000-0000000000' || p_emp)::uuid and work_date = p_date
$$;

select t28.eq('within grace (10 min, grace 10): no deduction row', t28.row_of('f1'), 'none');
select t28.eq('45 min -> late, 75, with its rule snapshot, hours_late NULL', t28.row_of('f2'), 'late|75|45|30|50|false|-');
select t28.eq('31 min -> late, 52', t28.row_of('f3'), 'late|52|31|30|50|false|-');
select t28.eq('301 min -> ABSENT, 1000, flagged converted', t28.row_of('f4'), 'absent|1000|301|30|50|true|-');
select t28.eq('very low salary: first block alone exceeds half a day -> absence of the full daily wage', t28.row_of('f5'), 'absent|96.15|20|30|50|true|-');
select t28.eq('300 min = exactly half a day: stays a lateness charge of 500', t28.row_of('f7'), 'late|500|300|30|50|false|-');
select t28.eq('admin override to late with no minutes: no row (and no KES 0 notice)', t28.row_of('f6'), 'none');
select t28.eq('a day that already has a (pre-28) late row is left alone: no extra absence', t28.row_of('f8'), 'late|0|-|-|-|false|0');
select t28.eq('no clock-in, no leave: plain absence, no rule snapshot', t28.row_of('f9'), 'absent|1000|-|-|-|false|-');

select t28.eq('converted day: attendance record keeps the truth (still late)',
  (select status from public.attendance_days where employee_id = '00000000-0000-0000-0000-0000000000f4' and work_date = '2026-03-10'), 'late');
select t28.eq('converted day: charged once, never absence + lateness',
  (select count(*) from public.deductions where employee_id = '00000000-0000-0000-0000-0000000000f4')::text, '1');

-- ----- employee notices: exactly one each, right wording
select t28.eq('f2 employee notice',
  (select title || ' / ' || body from public.notifications where profile_id = '00000000-0000-0000-0000-0000000000f2' and type = 'deduction_applied'),
  'Late arrival deduction / You were 45 minutes late on 10 Mar 2026. KES 75 has been deducted.');
select t28.eq('f4 employee notice says counted as an absent day',
  (select title || ' / ' || body from public.notifications where profile_id = '00000000-0000-0000-0000-0000000000f4' and type = 'deduction_applied'),
  'Counted as an absent day / You were 301 minutes late on 10 Mar 2026. That is more than half a working day, so it was counted as an absent day: KES 1,000 deducted.');
select t28.eq('f5 notice shows pence when the daily wage has them',
  (select body from public.notifications where profile_id = '00000000-0000-0000-0000-0000000000f5' and type = 'deduction_applied'),
  'You were 20 minutes late on 10 Mar 2026. That is more than half a working day, so it was counted as an absent day: KES 96.15 deducted.');
select t28.eq('no duplicate employee notice from the deduction trigger (one per late employee)',
  (select count(*) from public.notifications where profile_id in
     ('00000000-0000-0000-0000-0000000000f2','00000000-0000-0000-0000-0000000000f3','00000000-0000-0000-0000-0000000000f4','00000000-0000-0000-0000-0000000000f5','00000000-0000-0000-0000-0000000000f7')
     and type = 'deduction_applied')::text, '5');
select t28.eq('within grace / no-minutes / pre-28-row employees get no deduction notice at all',
  (select count(*) from public.notifications where profile_id in
     ('00000000-0000-0000-0000-0000000000f1','00000000-0000-0000-0000-0000000000f6','00000000-0000-0000-0000-0000000000f8')
     and type = 'deduction_applied')::text, '0');
select t28.eq('the old KES 0 notice is gone: no notification anywhere says KES 0',
  (select count(*) from public.notifications where body ~ 'KES 0( |\.|$)')::text, '0');
select t28.eq('plain absence (f9) is still announced by the trigger, in its unchanged wording',
  (select body from public.notifications where profile_id = '00000000-0000-0000-0000-0000000000f9' and type = 'deduction_applied'),
  'KES 1,000.00 deducted for being absent on 10 Mar 2026.');

-- ----- admin notices: one per late person, per admin
select t28.eq('admins: 5 late people x 2 admins = 10 notices',
  (select count(*) from public.notifications where type = 'lateness_deduction_admin')::text, '10');
select t28.eq('admin notice for f2 (guide wording)',
  (select body from public.notifications where type = 'lateness_deduction_admin' and profile_id = '00000000-0000-0000-0000-0000000000a1' and body like 'Jane Wanjiru%'),
  'Jane Wanjiru: 45 min late on 10 Mar, KES 75 deducted');
select t28.eq('admin notice for converted f4',
  (select body from public.notifications where type = 'lateness_deduction_admin' and profile_id = '00000000-0000-0000-0000-0000000000a2' and body like 'Cap Over%'),
  'Cap Over: 301 min late on 10 Mar, counted as an absent day, KES 1,000 deducted');
select t28.eq('admin notice links to the employee''s payroll page',
  (select link from public.notifications where type = 'lateness_deduction_admin' and profile_id = '00000000-0000-0000-0000-0000000000a1' and body like 'Jane Wanjiru%'),
  '/admin/payroll/employee/00000000-0000-0000-0000-0000000000f2');
select t28.eq('admins get no notice for anyone within grace or without minutes',
  (select count(*) from public.notifications where type = 'lateness_deduction_admin' and (body like 'Fay Grace%' or body like 'Override Only%' or body like 'Old Row%'))::text, '0');

-- ----- the existing end-of-day summary survives (counts come from attendance, incl. f8's pre-existing late row)
select t28.eq('end-of-day summary still sent to both admins',
  (select count(*) from public.notifications where type = 'day_close_summary')::text, '2');
select t28.eq('summary counts: 1 on time, 7 late (f2 f3 f4 f5 f6 f7 f8), 1 absent (f9)',
  (select distinct body from public.notifications where type = 'day_close_summary'), '1 on time, 7 late, 1 absent, 0 on leave.');

-- ----- re-run: idempotent for deductions and for lateness notices
select public.run_day_close('2026-03-10') as r2 \gset
select t28.eq('re-run: no new lateness rows', :'r2'::jsonb ->> 'late_deductions_recorded', '0');
select t28.eq('re-run: still 7 deduction rows (f2 f3 f4 f5 f7 + f8 legacy + f9 absent)',
  (select count(*) from public.deductions where work_date = '2026-03-10')::text, '7');
select t28.eq('re-run: employee lateness notices unchanged',
  (select count(*) from public.notifications where type = 'deduction_applied' and body like 'You were%')::text, '5');
select t28.eq('re-run: admin lateness notices unchanged',
  (select count(*) from public.notifications where type = 'lateness_deduction_admin')::text, '10');

-- ===================================================== G. settings changes never reinterpret old rows
update public.organization_settings set late_first_block_minutes = 15, late_first_block_amount_kes = 30
  where organization_id = '11111111-1111-1111-1111-111111111111';   -- 2/min
insert into public.attendance_days (organization_id, employee_id, work_date, status, minutes_late, work_location_id, late_minutes_since_start)
values ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000f2', '2026-03-12', 'late', 35, 'aaaaaaaa-0000-0000-0000-000000000001', 45);
select public.run_day_close('2026-03-12');
select t28.eq('new rule applies to a new day: 45 min at 30 per 15 = 90', t28.row_of('f2', '2026-03-12'), 'late|90|45|15|30|false|-');
select public.run_day_close('2026-03-10');
select t28.eq('...and the old day is untouched, still carrying the rule it was charged under', t28.row_of('f2'), 'late|75|45|30|50|false|-');
update public.organization_settings set late_first_block_minutes = 30, late_first_block_amount_kes = 50
  where organization_id = '11111111-1111-1111-1111-111111111111';

-- ===================================================== H. closed pay period: nothing written, nobody notified
insert into public.pay_periods (organization_id, period, start_date, end_date, status, closed_at)
values ('11111111-1111-1111-1111-111111111111', '2026-02', '2026-02-01', '2026-02-28', 'closed', now());
insert into public.attendance_days (organization_id, employee_id, work_date, status, minutes_late, work_location_id, late_minutes_since_start)
values ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000f2', '2026-02-10', 'late', 35, 'aaaaaaaa-0000-0000-0000-000000000001', 45);   -- Tuesday
delete from public.notifications where type in ('lateness_deduction_admin','pay_period_blocked') or body like 'You were%';
select public.run_day_close('2026-02-10') as rc \gset
select t28.eq('closed period: no deduction row written', t28.row_of('f2', '2026-02-10'), 'none');
select t28.eq('closed period: not counted as recorded', :'rc'::jsonb ->> 'late_deductions_recorded', '0');
select t28.eq('closed period: no lateness notice to the employee',
  (select count(*) from public.notifications where profile_id = '00000000-0000-0000-0000-0000000000f2' and type = 'deduction_applied')::text, '0');
select t28.eq('closed period: no lateness notice to admins',
  (select count(*) from public.notifications where type = 'lateness_deduction_admin')::text, '0');
select t28.eq('closed period: the existing pay_period_blocked notice still tells each admin',
  (select count(*) from public.notifications where type = 'pay_period_blocked')::text, '2');

-- ===================================================== I. holiday with a late clock-in: no deduction, no lateness notice
delete from public.notifications;
insert into public.attendance_days (organization_id, employee_id, work_date, status, minutes_late, work_location_id, late_minutes_since_start)
values ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000f2', '2026-03-11', 'late', 490, 'aaaaaaaa-0000-0000-0000-000000000001', 500);
select public.run_day_close('2026-03-11');
select t28.eq('holiday: late clock-in produces no deduction', t28.row_of('f2', '2026-03-11'), 'none');
select t28.eq('holiday: no lateness notices at all',
  (select count(*) from public.notifications where type in ('lateness_deduction_admin','deduction_applied'))::text, '0');

-- ===================================================== J. other deduction notices untouched
delete from public.notifications;
insert into public.deductions (organization_id, employee_id, work_date, deduction_type, amount, is_manual_adjustment, adjustment_reason)
values ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000f2', '2026-03-20', 'manual', 200, true, 'Late laptop return');
select t28.eq('manual deduction notice unchanged',
  (select body from public.notifications where profile_id = '00000000-0000-0000-0000-0000000000f2' and type = 'deduction_applied'),
  'KES 200.00 deducted on 20 Mar 2026: Late laptop return.');
insert into public.deductions (organization_id, employee_id, work_date, deduction_type, amount, hours_late)
values ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000f3', '2026-03-21', 'late', 100, 2);
select t28.eq('a legacy-style hourly late row (no snapshot) still notifies in the old wording',
  (select body from public.notifications where profile_id = '00000000-0000-0000-0000-0000000000f3' and type = 'deduction_applied'),
  'KES 100.00 deducted for arriving 2 hours late on 21 Mar 2026.');

do $$ begin raise notice 'ALL PHASE 28A LATENESS TESTS PASSED'; end $$;
rollback;
