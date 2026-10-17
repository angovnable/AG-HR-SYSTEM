-- supabase/tests/phase32_night_shifts.test.sql
--
-- Phase 31 (night shifts) tests (plain SQL). Run against a database migrated through 0033:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/phase32_night_shifts.test.sql
-- One transaction, ROLLED BACK. Never run against production.
--
-- Dates are RELATIVE to today (Africa/Nairobi), because applying and approving
-- depend on "has the shift date passed?". T = today; N = T-3 is the main shift
-- date and N+1 (T-2) the following day. All other dates are offsets of T too, so
-- the suite passes on any day.
--
-- Covers the guide's exit criteria for Phase 31:
--   * an employee can apply, the admin is notified, and approval after the shift
--     adds exactly the flat amount (frozen at approval), audited
--   * the night's clock-in does not produce a late deduction and creates no row
--   * the following day produces no deduction whether or not the employee attends
--   * a pending shift HOLDS that day (nothing written); approval makes the skip
--     final; a rejection / withdrawal-style release / reversal re-runs the normal
--     rules for that employee and date only (no second admin summary)
--   * the same night never also pays overtime (skipped, superseded, restored)
--   * day-close regression: the leave exemption, the holiday skip and the
--     summary survive the day_close_core() split
--   plus: closed periods (approve / reverse refused, reopen, snapshot, pay
--   summary), the shift date follows normal rules, the night window boundary,
--   rest day vs holiday precedence, ledger freeze, RLS and cross-tenant, audit.

begin;

create schema t32;
grant usage on schema t32 to authenticated;
create function t32.eq(p_label text, p_actual text, p_expected text) returns void language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'FAIL: % (expected %, got %)', p_label, p_expected, p_actual;
  end if;
  raise notice 'pass: %', p_label;
end $$;
create function t32.eq(p_label text, p_actual boolean, p_expected text) returns void language sql as $$
  select t32.eq(p_label, p_actual::text, p_expected)
$$;
create function t32.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', ('00000000-0000-0000-0000-0000000000' || p_id), true)
$$;
create function t32.raises(p_label text, p_sql text, p_expected text) returns void language plpgsql as $$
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
create function t32.u(p_id text) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-0000000000' || p_id)::uuid
$$;
-- today + offset days (Nairobi) / a Nairobi wall-clock instant on a date
create function t32.d(p_offset int) returns date language sql stable as $$ select public.nairobi_today() + p_offset $$;
create function t32.at(p_date date, p_time text) returns timestamptz language sql immutable as $$
  select (p_date::text || ' ' || p_time || '+03')::timestamptz
$$;
-- the night shift of an employee on a date (active one preferred, else any)
create function t32.shift(p_emp text, p_date date) returns uuid language sql stable as $$
  select id from public.night_shifts where employee_id = t32.u(p_emp) and shift_date = p_date
  order by (status in ('pending', 'approved') and not is_reversed) desc, created_at desc limit 1
$$;
create function t32.shift_col(p_emp text, p_date date, p_col text) returns text language plpgsql stable as $$
declare v text;
begin
  execute format('select %I::text from public.night_shifts where id = $1', p_col) into v using t32.shift(p_emp, p_date);
  return v;
end $$;
-- count of deductions of an employee on a date (non-reversed), by type or any
create function t32.deds(p_emp text, p_date date) returns text language sql stable as $$
  select count(*)::text from public.deductions
  where employee_id = t32.u(p_emp) and work_date = p_date and not is_reversed
$$;
create function t32.ded_col(p_emp text, p_date date, p_col text) returns text language plpgsql stable as $$
declare v text;
begin
  execute format('select %I::text from public.deductions where employee_id = $1 and work_date = $2 and not is_reversed', p_col)
    into v using t32.u(p_emp), p_date;
  return v;
end $$;
create function t32.day_col(p_emp text, p_date date, p_col text) returns text language plpgsql stable as $$
declare v text;
begin
  execute format('select %I::text from public.attendance_days where employee_id = $1 and work_date = $2', p_col)
    into v using t32.u(p_emp), p_date;
  return v;
end $$;
create function t32.notices(p_profile text, p_type text) returns text language sql stable as $$
  select count(*)::text from public.notifications where profile_id = t32.u(p_profile) and type = p_type
$$;
create function t32.ev(p_emp text, p_type text, p_at timestamptz) returns void language sql as $$
  insert into public.attendance_events
    (organization_id, employee_id, work_location_id, event_type, client_captured_at,
     latitude, longitude, accuracy_meters, distance_meters)
  values ('11111111-1111-1111-1111-111111111111', t32.u(p_emp), 'aaaaaaaa-0000-0000-0000-000000000001',
          p_type, p_at, -1.28, 36.82, 5, 1)
$$;
-- employee clocks in/out through the real RPC (the geofence check passes: same coordinates)
create function t32.clock(p_emp text, p_type text, p_at timestamptz) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform t32.as_user(p_emp);
  v := public.record_clock_event(p_type, p_at, -1.28, 36.82, 5);
  return v;
end $$;
create function t32.ot(p_emp text, p_date date, p_col text) returns text language plpgsql stable as $$
declare v text;
begin
  execute format('select %I::text from public.overtime_records where employee_id = $1 and work_date = $2', p_col)
    into v using t32.u(p_emp), p_date;
  return v;
end $$;

-- ---------------------------------------------------------------- fixtures
insert into auth.users (id, email)
select ('00000000-0000-0000-0000-0000000000' || id)::uuid, email from (values
  ('a1','ann@x.test'),('a2','hr@x.test'),
  ('e1','e1@x.test'),('e2','e2@x.test'),('e3','e3@x.test'),('e4','e4@x.test'),('e5','e5@x.test'),
  ('e6','e6@x.test'),('e7','e7@x.test'),('e8','e8@x.test'),('e9','e9@x.test'),('ea','ea@x.test'),
  ('eb','eb@x.test'),('ec','ec@x.test'),('ed','ed@x.test'),('ee','ee@x.test'),('ef','ef@x.test'),
  ('f2','f2@x.test'),('f3','f3@x.test'),('f4','f4@x.test'),
  ('b1','bob@y.test'),('f1','f1@y.test')
) v(id, email);

insert into public.organizations (id, name) values
  ('11111111-1111-1111-1111-111111111111', 'Org X'),
  ('22222222-2222-2222-2222-222222222222', 'Org Y');

insert into public.work_locations (id, organization_id, name, latitude, longitude, start_time, grace_period_minutes) values
  ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'HQ', -1.28, 36.82, '08:00', 10),
  ('bbbbbbbb-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222', 'HQ', -1.28, 36.82, '08:00', 10);

insert into public.profiles (id, organization_id, role, full_name, username, email, status, profile_completed, must_change_password, base_salary, work_location_id)
select t32.u(id), '11111111-1111-1111-1111-111111111111', role, name, id || 'x', id || '@x.test', 'active', true, false,
       case when role = 'employee' then 26000 end,
       case when role = 'employee' then 'aaaaaaaa-0000-0000-0000-000000000001'::uuid end
from (values
  ('a1','org_admin','Ann Admin'),('a2','hr_admin','Hal HR'),
  ('e1','employee','Jane Wanjiru'),('e2','employee','Bea Approved'),('e3','employee','Cal Came-in'),
  ('e4','employee','Dee Night-only'),('e5','employee','Eli Absent'),('e6','employee','Fay Late'),
  ('e7','employee','Gus Reversed'),('e8','employee','Hana Withdraws'),('e9','employee','Ivy Closed'),
  ('ea','employee','Joe Reopen'),('eb','employee','Kim Night-first'),('ec','employee','Lou Superseded'),
  ('ed','employee','Max Paid-OT'),('ee','employee','Ned Holiday'),('ef','employee','Ola Day-shift'),
  ('f2','employee','Pat Before-window'),('f3','employee','Quin At-window'),('f4','employee','Rae Leave')
) v(id, role, name);
insert into public.profiles (id, organization_id, role, full_name, username, email, status, profile_completed, must_change_password, base_salary, work_location_id) values
  (t32.u('b1'), '22222222-2222-2222-2222-222222222222', 'org_admin', 'Bob Admin', 'boby', 'bob@y.test', 'active', true, false, null, null),
  (t32.u('f1'), '22222222-2222-2222-2222-222222222222', 'employee',  'Fay Other', 'f1y',  'f1@y.test', 'active', true, false, 26000, 'bbbbbbbb-0000-0000-0000-000000000001');

-- Every weekday is a working day, so the suite does not depend on what day it runs.
update public.organization_settings set working_days_of_week = '{0,1,2,3,4,5,6}'
where organization_id = '11111111-1111-1111-1111-111111111111';

-- ---------------------------------------------------------------- defaults: night shifts are OFF until configured
select t32.eq('default: the night-shift amount is 0 (off)',
  (select trim_scale(night_shift_amount_kes)::text from public.organization_settings where organization_id = '11111111-1111-1111-1111-111111111111'), '0');
select t32.eq('default: the night window starts at 18:00',
  (select night_shift_window_start::text from public.organization_settings where organization_id = '11111111-1111-1111-1111-111111111111'), '18:00:00');

select t32.as_user('e1');
select t32.raises('off by default: an employee cannot apply',
  format($q$select public.apply_night_shift(%L)$q$, t32.d(2)), 'not switched on');

-- ---------------------------------------------------------------- settings (audited, validated, admin-only)
select t32.raises('an employee cannot change night-shift settings',
  $q$select public.update_night_shift_settings(2000, '18:00')$q$, 'Only an administrator');
select t32.as_user('a1');
select t32.raises('a negative amount is refused', $q$select public.update_night_shift_settings(-1, '18:00')$q$, 'between KES 0');
select t32.raises('an amount over KES 100,000 is refused', $q$select public.update_night_shift_settings(100001, '18:00')$q$, 'between KES 0');
select t32.raises('a window before noon is refused', $q$select public.update_night_shift_settings(2000, '09:00')$q$, '12:00 or later');
select public.update_night_shift_settings(2000, '18:00');
select t32.eq('the amount is saved',
  (select trim_scale(night_shift_amount_kes)::text from public.organization_settings where organization_id = '11111111-1111-1111-1111-111111111111'), '2000');
select t32.eq('the settings change is audited with before and after',
  (select (metadata ->> 'amount_before') || '->' || (metadata ->> 'amount_after') from public.audit_log where action = 'night_shift_settings_updated'), '0.00->2000.00');

-- ---------------------------------------------------------------- applying
-- Jane applies for T+2 herself.
select t32.as_user('e1');
select public.apply_night_shift(t32.d(2), null, '  Covering the delivery  ') as e1_shift \gset
select t32.eq('the application is pending', t32.shift_col('e1', t32.d(2), 'status'), 'pending');
select t32.eq('the note is trimmed and kept', t32.shift_col('e1', t32.d(2), 'note'), 'Covering the delivery');
select t32.eq('Ann (org admin) was told, once', t32.notices('a1', 'night_shift_applied'), '1');
select t32.eq('Hal (HR admin) was told, once',  t32.notices('a2', 'night_shift_applied'), '1');
select t32.eq('the notice names her, the date and the note',
  (select body from public.notifications where profile_id = t32.u('a1') and type = 'night_shift_applied'),
  'Jane Wanjiru applied for a night shift on ' || to_char(t32.d(2), 'FMDD Mon') || '. Note: Covering the delivery');
select t32.eq('the employee is not sent an admin-style notice', t32.notices('e1', 'night_shift_applied'), '0');
select t32.eq('the application is audited', (select count(*)::text from public.audit_log where action = 'night_shift_applied' and actor_id = t32.u('e1')), '1');
select t32.raises('a second application for the same date is refused',
  format($q$select public.apply_night_shift(%L)$q$, t32.d(2)), 'already pending or approved');
select t32.raises('an employee cannot apply for a date that has begun',
  format($q$select public.apply_night_shift(%L)$q$, t32.d(-1)), 'on or before the day it starts');
select t32.raises('an employee cannot apply more than 60 days ahead',
  format($q$select public.apply_night_shift(%L)$q$, t32.d(61)), 'up to 60 days');
select t32.raises('an employee cannot apply for someone else',
  format($q$select public.apply_night_shift(%L, %L)$q$, t32.d(5), t32.u('e2')), 'only apply for your own');
select t32.as_user('b1');
select t32.raises('another organisation''s admin cannot record one for this employee',
  format($q$select public.apply_night_shift(%L, %L)$q$, t32.d(5), t32.u('e2')), 'Employee not found');

-- Admin records shifts on behalf for the main date N = T-3 (e2..e7, e9 later).
select t32.as_user('a1');
select public.apply_night_shift(t32.d(-3), t32.u('e2'), 'Agreed by phone');
select public.apply_night_shift(t32.d(-3), t32.u('e3'));
select public.apply_night_shift(t32.d(-3), t32.u('e4'));
select public.apply_night_shift(t32.d(-3), t32.u('e5'));
select public.apply_night_shift(t32.d(-3), t32.u('e6'));
select public.apply_night_shift(t32.d(-3), t32.u('e7'));
select t32.eq('recording on behalf is audited as "recorded"',
  (select count(*)::text from public.audit_log where action = 'night_shift_recorded' and actor_id = t32.u('a1')), '6');
select t32.eq('the employee is told it was recorded for them',
  (select body from public.notifications where profile_id = t32.u('e2') and type = 'night_shift_applied'),
  'An administrator recorded a night shift for you on ' || to_char(t32.d(-3), 'FMDD Mon') || '. It will be approved after the shift.');
select t32.eq('...and the admins are NOT told about their own entry', t32.notices('a2', 'night_shift_applied'), '1');
select t32.raises('an admin cannot record one older than 31 days',
  format($q$select public.apply_night_shift(%L, %L)$q$, t32.d(-40), t32.u('e8')), 'last 31 days');
select t32.raises('an admin cannot record one for an admin',
  format($q$select public.apply_night_shift(%L, %L)$q$, t32.d(5), t32.u('a2')), 'Employee not found');

-- ---------------------------------------------------------------- approval guards
select t32.raises('cannot approve before the shift date has passed',
  format($q$select public.approve_night_shift(%L)$q$, t32.shift('e1', t32.d(2))), 'once the shift date has passed');
select t32.as_user('e2');
select t32.raises('an employee cannot approve', format($q$select public.approve_night_shift(%L)$q$, t32.shift('e2', t32.d(-3))), 'Only an administrator');
select t32.raises('an employee cannot reject', format($q$select public.reject_night_shift(%L, 'x')$q$, t32.shift('e2', t32.d(-3))), 'Only an administrator');
select t32.as_user('b1');
select t32.raises('another organisation''s admin cannot approve it',
  format($q$select public.approve_night_shift(%L)$q$, t32.shift('e2', t32.d(-3))), 'Night shift not found');
select t32.as_user('a1');
select t32.raises('rejecting needs a reason', format($q$select public.reject_night_shift(%L, '   ')$q$, t32.shift('e2', t32.d(-3))), 'reason is required');

-- ---------------------------------------------------------------- the night's clock-in (FR-NSH-05)
-- Dee works only the night: clocks in at 20:00 on N, no day shift.
select t32.eq('the night clock-in succeeds and says it is a night shift',
  (t32.clock('e4', 'clock_in', t32.at(t32.d(-3), '20:00')) ->> 'night_shift'), 'true');
select t32.eq('...it is never late',
  (select (public.record_clock_event('clock_out', t32.at(t32.d(-2), '06:10'), -1.28, 36.82, 5) ->> 'status') is null), 'true');
select t32.eq('...and creates no attendance row', (select count(*)::text from public.attendance_days where employee_id = t32.u('e4') and work_date = t32.d(-3)), '0');
select t32.eq('...and no row for the next day either (the clock-out does not create one)',
  (select count(*)::text from public.attendance_days where employee_id = t32.u('e4') and work_date = t32.d(-2)), '0');

-- Window boundary on the shift date: 17:59 is the day shift, 18:00 the night.
select t32.as_user('a1');
select public.apply_night_shift(t32.d(-8), t32.u('ef'));
select public.apply_night_shift(t32.d(-8), t32.u('f2'));
select public.apply_night_shift(t32.d(-8), t32.u('f3'));
select t32.as_user('ef');
select t32.eq('the shift date follows normal rules: an 08:30 clock-in is a late day-shift arrival',
  (t32.clock('ef', 'clock_in', t32.at(t32.d(-8), '08:30')) ->> 'status'), 'late');
select t32.eq('...and the row is created', t32.day_col('ef', t32.d(-8), 'status'), 'late');
select t32.eq('a later evening clock-in the same day changes nothing',
  (t32.clock('ef', 'clock_in', t32.at(t32.d(-8), '20:00')) ->> 'status'), 'late');
select t32.eq('17:59 is still the day shift (not flagged as the night)',
  (t32.clock('f2', 'clock_in', t32.at(t32.d(-8), '17:59')) ->> 'night_shift'), 'false');
select t32.eq('...and it creates a late row', t32.day_col('f2', t32.d(-8), 'status'), 'late');
select t32.eq('18:00 is the night',
  (t32.clock('f3', 'clock_in', t32.at(t32.d(-8), '18:00')) ->> 'night_shift'), 'true');
select t32.eq('...and creates no attendance row',
  (select count(*)::text from public.attendance_days where employee_id = t32.u('f3') and work_date = t32.d(-8)), '0');
select t32.eq('with NO night shift an evening first clock-in is a normal day arrival (not the night)',
  (t32.clock('f4', 'clock_in', t32.at(t32.d(-8), '20:00')) ->> 'night_shift'), 'false');
select t32.eq('...and it is late', t32.day_col('f4', t32.d(-8), 'status'), 'late');

-- ---------------------------------------------------------------- the day after: held while pending (FR-NSH-07)
-- Cal comes in on N+1 at 09:30 (90 min after the 08:00 start): stored as on time under a pending label.
select t32.eq('a clock-in the day after a PENDING shift is never late',
  (t32.clock('e3', 'clock_in', t32.at(t32.d(-2), '09:30')) ->> 'status'), 'on_time');
select t32.eq('...it carries the pending label', t32.day_col('e3', t32.d(-2), 'non_deductible_reason'), 'night_shift_pending');
select t32.eq('...with no minutes counted', t32.day_col('e3', t32.d(-2), 'late_minutes_since_start'), '0');
-- Fay also comes in 90 min late on N+1.
select t32.clock('e6', 'clock_in', t32.at(t32.d(-2), '09:30'));
select t32.eq('night_shift_hold() is true the day after a pending shift', public.night_shift_hold(t32.u('e5'), t32.d(-2)), 'true');
select t32.eq('...and false on the shift date itself', public.night_shift_hold(t32.u('e5'), t32.d(-3)), 'false');
select t32.eq('...and false the day after that', public.night_shift_hold(t32.u('e5'), t32.d(-1)), 'false');

-- Day-close for the SHIFT date N: the normal rules apply. Dee only worked the
-- night, so her day shift is a genuine absence (guide: the admin can override).
select public.run_day_close(t32.d(-3)) as dc_n \gset
select t32.eq('shift date: Dee (night only) is a genuine absence', t32.ded_col('e4', t32.d(-3), 'deduction_type'), 'absent');
select t32.eq('shift date: the others who did not attend are absent too (Eli)', t32.ded_col('e5', t32.d(-3), 'deduction_type'), 'absent');

-- Day-close for the FOLLOWING day N+1 while the shifts are pending: HELD.
select count(*) as summaries_before from public.notifications where type = 'day_close_summary' and profile_id in (t32.u('a1'), t32.u('a2')) \gset
select public.run_day_close(t32.d(-2)) as dc_n1 \gset
select t32.eq('the result reports the held employees (6: Bea, Cal, Dee, Eli, Fay, Gus)', (:'dc_n1'::jsonb ->> 'held_night_shift'), '6');
select t32.eq('held: Eli (no show) has no deduction', t32.deds('e5', t32.d(-2)), '0');
select t32.eq('held: Eli has no attendance row either', (select count(*)::text from public.attendance_days where employee_id = t32.u('e5') and work_date = t32.d(-2)), '0');
select t32.eq('held: Fay (90 min late) has no deduction', t32.deds('e6', t32.d(-2)), '0');
select t32.eq('held: Cal (90 min late) has no deduction', t32.deds('e3', t32.d(-2)), '0');
select t32.eq('an employee with NO shift is deducted as normal (Jane is absent)', t32.ded_col('e1', t32.d(-2), 'deduction_type'), 'absent');
select t32.eq('...and so is Hana (no shift)', t32.deds('e8', t32.d(-2)), '1');
select t32.eq('the end-of-day summary still goes out (one per admin of the organisation)',
  (select count(*) - :summaries_before from public.notifications where type = 'day_close_summary' and profile_id in (t32.u('a1'), t32.u('a2')))::text, '2');

-- ---------------------------------------------------------------- approval (FR-NSH-04)
select t32.as_user('a1');
select public.approve_night_shift(t32.shift('e2', t32.d(-3))) as appr \gset
select t32.eq('approval pays exactly the flat amount', t32.shift_col('e2', t32.d(-3), 'amount'), '2000.00');
select t32.eq('...into the pay period of the shift date', t32.shift_col('e2', t32.d(-3), 'pay_period'), to_char(t32.d(-3), 'YYYY-MM'));
select t32.eq('...status approved, decided by Ann', t32.shift_col('e2', t32.d(-3), 'status') || ' ' || (t32.shift_col('e2', t32.d(-3), 'decided_by') = t32.u('a1')::text), 'approved true');
select t32.eq('the approval result carries the amount', (:'appr'::jsonb ->> 'amount'), '2000.00');
select t32.eq('the employee is told, with amount, month and the rest day',
  (select body from public.notifications where profile_id = t32.u('e2') and type = 'night_shift_approved'),
  'Your night shift on ' || to_char(t32.d(-3), 'FMDD Mon') || ' was approved: KES 2,000.00 added to your '
    || to_char(t32.d(-3), 'FMMonth') || ' pay. The following day (' || to_char(t32.d(-2), 'FMDD Mon') || ') is a rest day.');
select t32.eq('the approval is audited', (select (metadata ->> 'amount') from public.audit_log where action = 'night_shift_approved' and target_id = t32.shift('e2', t32.d(-3))), '2000.00');
select t32.raises('approving twice is refused', format($q$select public.approve_night_shift(%L)$q$, t32.shift('e2', t32.d(-3))), 'already been decided');
select t32.raises('an approved shift cannot be rejected', format($q$select public.reject_night_shift(%L, 'x')$q$, t32.shift('e2', t32.d(-3))), 'already been decided');

-- a later amount change does not reinterpret the approved row
select public.update_night_shift_settings(2500, '18:00');
select t32.eq('a later amount change leaves the approved amount alone', t32.shift_col('e2', t32.d(-3), 'amount'), '2000.00');
select public.update_night_shift_settings(2000, '18:00');

-- Cal's pending-labelled clock-in on N+1 becomes the final rest-day label
select public.approve_night_shift(t32.shift('e3', t32.d(-3)));
select public.approve_night_shift(t32.shift('e7', t32.d(-3)));
select t32.eq('Cal: the pending label became "rest day after night shift"', t32.day_col('e3', t32.d(-2), 'non_deductible_reason'), 'post_night_shift');
select t32.eq('Cal: still on time, no minutes', t32.day_col('e3', t32.d(-2), 'status') || ' ' || t32.day_col('e3', t32.d(-2), 'minutes_late'), 'on_time 0');
select t32.eq('non_deductible_day_reason() reports the rest day', public.non_deductible_day_reason(t32.u('e2'), t32.d(-2)), 'post_night_shift');
select t32.eq('...but not on the shift date', coalesce(public.non_deductible_day_reason(t32.u('e2'), t32.d(-3)), 'none'), 'none');

-- Re-running the following day after the approvals: approved employees are SKIPPED
-- whether or not they attended (Cal came in, Bea and Gus did not).
select public.run_day_close(t32.d(-2));
select t32.eq('approved + attended: no deduction (Cal)', t32.deds('e3', t32.d(-2)), '0');
select t32.eq('approved + did not attend: no absence (Bea)', t32.deds('e2', t32.d(-2)), '0');
select t32.eq('approved + did not attend: no absence row (Gus)', (select count(*)::text from public.attendance_days where employee_id = t32.u('e7') and work_date = t32.d(-2)), '0');
select t32.eq('still held while pending: Eli', t32.deds('e5', t32.d(-2)), '0');

-- ---------------------------------------------------------------- rejection releases the hold (FR-NSH-07)
select count(*) as summaries_before2 from public.notifications where type = 'day_close_summary' \gset
select public.reject_night_shift(t32.shift('e5', t32.d(-3)), 'Never agreed with the shift lead');
select t32.eq('Eli: rejected with the reason kept', t32.shift_col('e5', t32.d(-3), 'status') || ' | ' || t32.shift_col('e5', t32.d(-3), 'decision_reason'),
  'rejected | Never agreed with the shift lead');
select t32.eq('Eli: the normal absence is applied for the following day',
  t32.ded_col('e5', t32.d(-2), 'deduction_type') || ' ' || t32.ded_col('e5', t32.d(-2), 'amount'),
  'absent ' || round(26000 / (select working_days_per_month from public.organization_settings where organization_id = '11111111-1111-1111-1111-111111111111'), 2)::text);
select t32.eq('Eli is told why and about the deduction', t32.notices('e5', 'night_shift_rejected') || '/' || t32.notices('e5', 'deduction_applied'), '1/2');
select t32.eq('...the rejection notice carries the reason',
  (select body from public.notifications where profile_id = t32.u('e5') and type = 'night_shift_rejected'),
  'Your night shift on ' || to_char(t32.d(-3), 'FMDD Mon') || ' was not approved: Never agreed with the shift lead');

select public.reject_night_shift(t32.shift('e6', t32.d(-3)), 'Not needed that night');
select t32.eq('Fay: the clock-in is re-classified from the real arrival time (late)',
  t32.day_col('e6', t32.d(-2), 'status') || ' ' || t32.day_col('e6', t32.d(-2), 'late_minutes_since_start') || ' ' || coalesce(t32.day_col('e6', t32.d(-2), 'non_deductible_reason'), 'none'),
  'late 90 none');
select t32.eq('Fay: the scaled lateness rule is applied (90 min = KES 150, not converted)',
  t32.ded_col('e6', t32.d(-2), 'deduction_type') || ' ' || t32.ded_col('e6', t32.d(-2), 'amount') || ' ' || t32.ded_col('e6', t32.d(-2), 'late_minutes'),
  'late 150.00 90');
select t32.eq('the re-run sent NO second admin summary',
  (select count(*) - :summaries_before2 from public.notifications where type = 'day_close_summary')::text, '0');
select t32.eq('...and told the admins about the lateness deduction (per person)',
  (select count(*)::text from public.notifications where profile_id = t32.u('a1') and type = 'lateness_deduction_admin' and body like 'Fay Late:%'), '1');

-- idempotent: the scheduled run afterwards writes nothing twice
select public.run_day_close(t32.d(-2));
select t32.eq('re-running the day does not duplicate Eli''s deduction', t32.deds('e5', t32.d(-2)), '1');
select t32.eq('...or Fay''s', t32.deds('e6', t32.d(-2)), '1');

-- ---------------------------------------------------------------- reversal also releases the hold (judgement call #3)
select t32.raises('reversing needs a reason', format($q$select public.reverse_night_shift(%L, ' ')$q$, t32.shift('e7', t32.d(-3))), 'reason is required');
select t32.raises('a pending/rejected shift cannot be reversed', format($q$select public.reverse_night_shift(%L, 'x')$q$, t32.shift('e5', t32.d(-3))), 'Only an approved');
select public.reverse_night_shift(t32.shift('e7', t32.d(-3)), 'Approved the wrong person');
select t32.eq('Gus: reversed, the row stays', t32.shift_col('e7', t32.d(-3), 'status') || ' ' || t32.shift_col('e7', t32.d(-3), 'is_reversed'), 'approved true');
select t32.eq('Gus: the following day is back on the normal rules (absent)', t32.ded_col('e7', t32.d(-2), 'deduction_type'), 'absent');
select t32.eq('Gus is told it was reversed',
  (select body from public.notifications where profile_id = t32.u('e7') and type = 'night_shift_reversed'),
  'The KES 2,000.00 night shift pay for ' || to_char(t32.d(-3), 'FMDD Mon') || ' was reversed: Approved the wrong person.');
select t32.eq('the rest-day rule no longer applies to him', coalesce(public.non_deductible_day_reason(t32.u('e7'), t32.d(-2)), 'none'), 'none');
select t32.raises('a reversal cannot be repeated', format($q$select public.reverse_night_shift(%L, 'again')$q$, t32.shift('e7', t32.d(-3))), 'already reversed');
-- the date is free for a new application after a reversal
select public.apply_night_shift(t32.d(-3), t32.u('e7'));
select t32.eq('after a reversal the same date can be applied for again',
  (select count(*)::text from public.night_shifts where employee_id = t32.u('e7') and shift_date = t32.d(-3)), '2');

-- ---------------------------------------------------------------- ledger freeze + one active per date
select t32.raises('a decided shift''s amount cannot be edited directly',
  format($q$update public.night_shifts set amount = 99999 where id = %L$q$, t32.shift('e2', t32.d(-3))), 'cannot be edited');
select t32.raises('a decided shift cannot change status',
  format($q$update public.night_shifts set status = 'pending' where id = %L$q$, t32.shift('e2', t32.d(-3))), 'cannot change status');
select t32.raises('a pending shift cannot be reversed directly',
  format($q$update public.night_shifts set is_reversed = true, reversed_reason = 'x' where id = %L$q$, t32.shift('e7', t32.d(-3))), 'Only an approved');
select t32.raises('the database allows only one active shift per employee per date',
  format($q$insert into public.night_shifts (organization_id, employee_id, shift_date, applied_by) values ('11111111-1111-1111-1111-111111111111', %L, %L, %L)$q$,
         t32.u('e2'), t32.d(-3), t32.u('a1')), 'duplicate key');

-- ---------------------------------------------------------------- withdrawal
select t32.as_user('e8');
select public.apply_night_shift(t32.d(3)) as e8_shift \gset
select public.cancel_night_shift(:'e8_shift');
select t32.eq('Hana withdrew it', t32.shift_col('e8', t32.d(3), 'status'), 'cancelled');
select t32.eq('the withdrawal is audited', (select count(*)::text from public.audit_log where action = 'night_shift_withdrawn' and actor_id = t32.u('e8')), '1');
select t32.raises('a withdrawn shift cannot be withdrawn again', format($q$select public.cancel_night_shift(%L)$q$, :'e8_shift'), 'Only a pending');
select public.apply_night_shift(t32.d(3));
select t32.eq('...and the date can be applied for afresh', (select count(*)::text from public.night_shifts where employee_id = t32.u('e8') and shift_date = t32.d(3)), '2');
insert into public.night_shifts (organization_id, employee_id, shift_date, applied_by)
values ('11111111-1111-1111-1111-111111111111', t32.u('e8'), t32.d(-1), t32.u('e8'));
select t32.raises('once the shift date has begun only an admin can reject it',
  format($q$select public.cancel_night_shift(%L)$q$, t32.shift('e8', t32.d(-1))), 'has begun');
select t32.as_user('e2');
select t32.raises('an employee cannot withdraw someone else''s application',
  format($q$select public.cancel_night_shift(%L)$q$, t32.shift('e1', t32.d(2))), 'Night shift not found');

-- ---------------------------------------------------------------- leave still wins (FR-LV-05 regression through the split)
select t32.as_user('a1');
insert into public.leave_requests (organization_id, employee_id, leave_type_id, start_date, end_date, reason, status)
select '11111111-1111-1111-1111-111111111111', t32.u('f4'), lt.id, t32.d(-6), t32.d(-6), 'Family', 'approved'
from public.leave_types lt where lt.organization_id = '11111111-1111-1111-1111-111111111111' and lt.type_key = 'annual';
select public.run_day_close(t32.d(-6));
select t32.eq('regression: an employee on approved leave is on_leave with no deduction',
  t32.day_col('f4', t32.d(-6), 'status') || ' ' || t32.deds('f4', t32.d(-6)), 'on_leave 0');

-- ---------------------------------------------------------------- holiday precedence and rest-day label
insert into public.public_holidays (organization_id, name, holiday_date)
values ('11111111-1111-1111-1111-111111111111', 'Test Holiday', t32.d(-20));
insert into public.night_shifts (organization_id, employee_id, shift_date, status, applied_by, decided_by, decided_at, amount, pay_period)
values ('11111111-1111-1111-1111-111111111111', t32.u('ee'), t32.d(-21), 'approved', t32.u('a1'), t32.u('a1'), now(), 2000, public.pay_period_of(t32.d(-21)));
select t32.eq('a holiday after an approved shift reports the holiday first', public.non_deductible_day_reason(t32.u('ee'), t32.d(-20)), 'public_holiday');
select public.run_day_close(t32.d(-20));
select t32.eq('regression: the holiday skip survives (day-close writes nothing for the organisation on it)',
  (select (select count(*) from public.deductions where organization_id = '11111111-1111-1111-1111-111111111111' and work_date = t32.d(-20))
        + (select count(*) from public.attendance_days where organization_id = '11111111-1111-1111-1111-111111111111' and work_date = t32.d(-20)))::text, '0');

-- ---------------------------------------------------------------- overtime: never the same hours (FR-NSH-09)
select public.update_overtime_settings(500, 6);
select public.set_location_overtime_start('aaaaaaaa-0000-0000-0000-000000000001', '21:00');
-- X = T-5: Kim has a PENDING night shift; Lou and Max have ordinary overtime.
select t32.as_user('a1');
select public.apply_night_shift(t32.d(-5), t32.u('eb'));
select t32.ev('eb', 'clock_in', t32.at(t32.d(-5), '08:00'));
select t32.ev('ec', 'clock_in', t32.at(t32.d(-5), '08:00'));
select t32.ev('ed', 'clock_in', t32.at(t32.d(-5), '08:00'));
select public.run_overtime_check(t32.at(t32.d(-5), '21:15')) as ot1 \gset
select t32.eq('overtime opens for the two ordinary employees only (Lou, Max)', (:'ot1'::jsonb ->> 'opened'), '2');
select t32.eq('Kim (pending night shift) gets NO overtime record',
  (select count(*)::text from public.overtime_records where employee_id = t32.u('eb')), '0');
select t32.eq('Kim: still none a quarter hour later', (public.run_overtime_check(t32.at(t32.d(-5), '21:30')) ->> 'opened'), '0');

-- Lou: a record is already open when a night shift is recorded -> superseded.
select t32.eq('Lou has an open overtime record', t32.ot('ec', t32.d(-5), 'status'), 'open');
select t32.eq('the admins got one overtime notice per person (Lou and Max)',
  (select count(*)::text from public.notifications where profile_id = t32.u('a1') and type = 'overtime_pending'), '2');
select public.apply_night_shift(t32.d(-5), t32.u('ec'));
select t32.eq('recording a night shift sets the open overtime aside', t32.ot('ec', t32.d(-5), 'status') || ' (was ' || t32.ot('ec', t32.d(-5), 'status_before_superseded') || ')', 'superseded (was open)');
select t32.eq('the job does not open a second record or a second notice',
  (public.run_overtime_check(t32.at(t32.d(-5), '21:45')) ->> 'opened') || '/' ||
  (select count(*)::text from public.notifications where profile_id = t32.u('a1') and type = 'overtime_pending'), '0/2');
select t32.raises('a superseded overtime record cannot be approved',
  format($q$select public.approve_overtime(%L)$q$, (select id from public.overtime_records where employee_id = t32.u('ec'))), 'replaced by a night shift');
select t32.raises('...nor rejected',
  format($q$select public.reject_overtime(%L, 'x')$q$, (select id from public.overtime_records where employee_id = t32.u('ec'))), 'replaced by a night shift');
select t32.raises('...nor edited around the functions',
  format($q$update public.overtime_records set status = 'approved' where employee_id = t32.u('ec')$q$), 'can only be restored');
-- the night shift goes away -> overtime comes back
select public.reject_night_shift(t32.shift('ec', t32.d(-5)), 'Not agreed');
select t32.eq('rejecting the night shift restores the overtime record', t32.ot('ec', t32.d(-5), 'status') || '/' || coalesce(t32.ot('ec', t32.d(-5), 'status_before_superseded'), 'null'), 'open/null');
select t32.ev('ec', 'clock_out', t32.at(t32.d(-5), '22:30'));
select t32.eq('...and it completes normally once the employee clocks out', (public.run_overtime_check(t32.at(t32.d(-5), '22:45')) ->> 'completed'), '1');
select t32.eq('...as 90 pending minutes', t32.ot('ec', t32.d(-5), 'status') || ' ' || t32.ot('ec', t32.d(-5), 'minutes_worked'), 'pending 90');

-- Max: overtime already APPROVED -> a night shift cannot be added.
select t32.ev('ed', 'clock_out', t32.at(t32.d(-5), '22:30'));
select public.run_overtime_check(t32.at(t32.d(-5), '22:45'));
select public.approve_overtime((select id from public.overtime_records where employee_id = t32.u('ed')));
select t32.raises('an admin cannot record a night shift over approved overtime',
  format($q$select public.apply_night_shift(%L, %L)$q$, t32.d(-5), t32.u('ed')), 'Reverse it on the Overtime page first');
select t32.eq('...and the overtime is untouched', t32.ot('ed', t32.d(-5), 'status') || ' ' || t32.ot('ed', t32.d(-5), 'amount'), 'approved 750.00');
-- after the overtime is reversed, the night shift can be recorded
select public.reverse_overtime((select id from public.overtime_records where employee_id = t32.u('ed')), 'Pay the night shift instead');
select public.apply_night_shift(t32.d(-5), t32.u('ed'));
select t32.eq('after reversing the overtime the night shift is accepted', t32.shift_col('ed', t32.d(-5), 'status'), 'pending');
select t32.eq('...and the reversed overtime is left as it was (not superseded)', t32.ot('ed', t32.d(-5), 'status') || ' ' || t32.ot('ed', t32.d(-5), 'is_reversed'), 'approved true');

-- ---------------------------------------------------------------- closed pay periods (FR-NSH-08)
-- Two months back, so the month is certainly over and day-close has long run.
select to_char(date_trunc('month', t32.d(0)) - interval '2 months', 'YYYY-MM') as p2 \gset
select (date_trunc('month', t32.d(0)) - interval '2 months')::date as p2_start \gset
insert into public.night_shifts (organization_id, employee_id, shift_date, applied_by)
values ('11111111-1111-1111-1111-111111111111', t32.u('e9'), :'p2_start'::date + 4, t32.u('a1')),
       ('11111111-1111-1111-1111-111111111111', t32.u('ea'), :'p2_start'::date + 9, t32.u('a1'));
select t32.as_user('a1');
select public.close_pay_period(:'p2') as closed \gset
select t32.eq('the month closed', (:'closed'::jsonb ->> 'period'), :'p2');

-- Rejecting in a closed month works, but the deduction cannot be re-applied.
select public.reject_night_shift(t32.shift('e9', :'p2_start'::date + 4), 'Cancelled by the client');
select t32.eq('closed month: the rejection stands', t32.shift_col('e9', :'p2_start'::date + 4, 'status'), 'rejected');
select t32.eq('closed month: no deduction could be written', t32.deds('e9', :'p2_start'::date + 5), '0');
select t32.eq('closed month: the admins are told the deduction could not be re-applied',
  (select count(*)::text from public.notifications where profile_id = t32.u('a1') and type = 'pay_period_blocked' and title = 'A deduction could not be re-applied'), '1');

-- Approving / reversing in a closed month is refused; reopen, approve, close again.
select t32.raises('closed month: approval is refused',
  format($q$select public.approve_night_shift(%L)$q$, t32.shift('ea', :'p2_start'::date + 9)), 'is closed');
select public.reopen_pay_period(:'p2', 'Late night-shift approval');
select public.approve_night_shift(t32.shift('ea', :'p2_start'::date + 9));
select t32.eq('after reopening, the approval pays into that month', t32.shift_col('ea', :'p2_start'::date + 9, 'pay_period'), :'p2');
select public.close_pay_period(:'p2') as closed2 \gset
select t32.eq('the snapshot carries the night shift total',
  (select total_night_shift::text from public.pay_period_entries where employee_id = t32.u('ea') and period = :'p2'), '2000.00');
select t32.eq('...its count and its line',
  (select night_shift_count::text || ' ' || (night_shift_lines -> 0 ->> 'amount') || ' ' || (night_shift_lines -> 0 ->> 'work_date')
   from public.pay_period_entries where employee_id = t32.u('ea') and period = :'p2'),
  '1 2000.00 ' || (:'p2_start'::date + 9)::text);
select t32.eq('net pay = base + night shifts (no other lines that month)',
  (select net_pay::text from public.pay_period_entries where employee_id = t32.u('ea') and period = :'p2'), '28000.00');
select t32.eq('the close audit entry carries the night-shift total',
  (select max((metadata ->> 'total_night_shift')::numeric)::text from public.audit_log where action = 'pay_period_closed' and metadata ->> 'period' = :'p2'), '2000.00');
select t32.eq('the pay summary notice includes the night shifts',
  (select bool_or(body like '%+KES 2,000.00 night shifts%') from public.notifications where profile_id = t32.u('ea') and type = 'pay_summary'), 'true');
select t32.eq('...and an employee without night shifts keeps the old wording',
  (select bool_and(body not like '%night shifts%') from public.notifications where profile_id = t32.u('e9') and type = 'pay_summary'), 'true');
select t32.raises('closed month: reversing is refused',
  format($q$select public.reverse_night_shift(%L, 'x')$q$, t32.shift('ea', :'p2_start'::date + 9)), 'is closed');

-- ---------------------------------------------------------------- RLS and tenancy
select t32.as_user('e2');
set local role authenticated;
select t32.eq('an employee sees only their own night shifts', (select count(*)::text from public.night_shifts where employee_id <> t32.u('e2')), '0');
select t32.eq('...and does see their own', (select count(*)::text from public.night_shifts where employee_id = t32.u('e2')), '1');
select t32.raises('an employee cannot insert a shift directly',
  format($q$insert into public.night_shifts (organization_id, employee_id, shift_date, applied_by) values ('11111111-1111-1111-1111-111111111111', %L, %L, %L)$q$,
         t32.u('e2'), t32.d(9), t32.u('e2')), 'row-level security');
update public.night_shifts set amount = 1 where employee_id = t32.u('e2');
reset role;
select t32.eq('an employee''s direct update changes nothing (no policy)', t32.shift_col('e2', t32.d(-3), 'amount'), '2000.00');
select t32.as_user('b1');
set local role authenticated;
select t32.eq('another organisation''s admin sees none of it', (select count(*)::text from public.night_shifts), '0');
reset role;
select t32.as_user('a1');
set local role authenticated;
select t32.eq('an admin sees the whole organisation (and only it)',
  (select count(*) = (select count(*) from public.night_shifts where organization_id = '11111111-1111-1111-1111-111111111111') from public.night_shifts)::text, 'true');
select t32.raises('day-close is not callable by a signed-in user', format($q$select public.run_day_close(%L)$q$, t32.d(-2)), 'permission denied');
select t32.raises('the single-employee re-run is not callable by a signed-in user',
  format($q$select public.day_close_core(%L, %L, false)$q$, t32.d(-2), t32.u('e1')), 'permission denied');
select t32.raises('the hold helper is not callable by a signed-in user',
  format($q$select public.night_shift_hold(%L, %L)$q$, t32.u('e1'), t32.d(-2)), 'permission denied');
reset role;

rollback;
