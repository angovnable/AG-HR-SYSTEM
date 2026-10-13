-- supabase/tests/phase30_overtime.test.sql
--
-- Phase 30 tests (plain SQL). Run against a database migrated through 0031:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/phase30_overtime.test.sql
-- One transaction, ROLLED BACK. Never run against production.
--
-- Covers the guide's exit criteria for Phase 30:
--   * an employee still clocked in past the admin-set time triggers ONE admin
--     notification (per admin), and re-running the job adds nothing
--   * clocking out + approving adds exactly the expected amount (minutes x
--     rate / 60, nearest shilling) and notifies the employee; rejection adds
--     nothing; a reversal removes it
--   * no record on a public holiday or a closure day (exempt staff still get one)
--   * a closed period refuses approval and reversal; reopening allows them
--   * the pay snapshot, net pay and the pay summary notice agree
--   plus the edge cases the design depends on: clock-in after the start time,
--   the daily cap, forgotten clock-outs, a late-synced offline clock-out
--   (false alarm), an ordinary morning not opening last night, a forgotten
--   clock-out not opening a record every night, off switches, RLS, audit.

begin;

create schema t30;
grant usage on schema t30 to authenticated;
create function t30.eq(p_label text, p_actual text, p_expected text) returns void language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'FAIL: % (expected %, got %)', p_label, p_expected, p_actual;
  end if;
  raise notice 'pass: %', p_label;
end $$;
create function t30.eq(p_label text, p_actual boolean, p_expected text) returns void language sql as $$
  select t30.eq(p_label, p_actual::text, p_expected)
$$;
create function t30.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', ('00000000-0000-0000-0000-0000000000' || p_id), true)
$$;
-- Runs p_sql and requires it to raise an error containing p_expected.
create function t30.raises(p_label text, p_sql text, p_expected text) returns void language plpgsql as $$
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
-- uuid of an employee fixture ('e1' ...)
create function t30.u(p_id text) returns uuid language sql immutable as $$
  select ('00000000-0000-0000-0000-0000000000' || p_id)::uuid
$$;
-- the overtime record of an employee on a date
create function t30.rec(p_emp text, p_date text) returns uuid language sql stable as $$
  select id from public.overtime_records where employee_id = t30.u(p_emp) and work_date = p_date::date
$$;
create function t30.rec_col(p_emp text, p_date text, p_col text) returns text language plpgsql stable as $$
declare v text;
begin
  execute format('select %I::text from public.overtime_records where employee_id = $1 and work_date = $2::date', p_col)
    into v using t30.u(p_emp), p_date;
  return v;
end $$;
-- record a clock event for an employee at a Nairobi-offset timestamp
create function t30.ev(p_emp text, p_type text, p_at text) returns void language sql as $$
  insert into public.attendance_events
    (organization_id, employee_id, work_location_id, event_type, client_captured_at,
     latitude, longitude, accuracy_meters, distance_meters)
  values ('11111111-1111-1111-1111-111111111111', t30.u(p_emp), 'aaaaaaaa-0000-0000-0000-000000000001',
          p_type, p_at::timestamptz, -1.28, 36.82, 5, 1)
$$;
create function t30.run(p_at text) returns jsonb language sql as $$
  select public.run_overtime_check(p_at::timestamptz)
$$;
create function t30.notices(p_profile text, p_type text) returns text language sql stable as $$
  select count(*)::text from public.notifications where profile_id = t30.u(p_profile) and type = p_type
$$;

-- ---------------------------------------------------------------- fixtures
-- March 2026: Sun 1, Tue 10, Wed 11, Thu 12 (holiday), Fri 13, Sun 15, Mon 16, Tue 17 (closure 16-17),
-- Wed 18, Thu 19, Tue 31. Nairobi is UTC+3 all year (no DST), so '+03' literals are exact.
insert into auth.users (id, email)
select ('00000000-0000-0000-0000-0000000000' || id)::uuid, email from (values
  ('a1','ann@x.test'),('a2','hr@x.test'),
  ('e1','e1@x.test'),('e2','e2@x.test'),('e3','e3@x.test'),('e4','e4@x.test'),('e5','e5@x.test'),
  ('e6','e6@x.test'),('e7','e7@x.test'),('e8','e8@x.test'),('e9','e9@x.test'),('ea','ea@x.test'),('eb','eb@x.test'),
  ('b1','bob@y.test'),('f1','f1@y.test')
) v(id, email);

insert into public.organizations (id, name) values
  ('11111111-1111-1111-1111-111111111111', 'Org X'),
  ('22222222-2222-2222-2222-222222222222', 'Org Y');

insert into public.work_locations (id, organization_id, name, latitude, longitude, start_time, grace_period_minutes) values
  ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'HQ', -1.28, 36.82, '08:00', 10),
  ('bbbbbbbb-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222', 'HQ', -1.28, 36.82, '08:00', 10);

insert into public.profiles (id, organization_id, role, full_name, username, email, status, profile_completed, must_change_password, base_salary, work_location_id) values
  (t30.u('a1'), '11111111-1111-1111-1111-111111111111', 'org_admin', 'Ann Admin',  'annx', 'ann@x.test', 'active', true, false, null,  null),
  (t30.u('a2'), '11111111-1111-1111-1111-111111111111', 'hr_admin',  'Hal HR',     'halx', 'hr@x.test',  'active', true, false, null,  null),
  (t30.u('e1'), '11111111-1111-1111-1111-111111111111', 'employee',  'Jane Wanjiru','e1x', 'e1@x.test', 'active', true, false, 26000, 'aaaaaaaa-0000-0000-0000-000000000001'),
  (t30.u('e2'), '11111111-1111-1111-1111-111111111111', 'employee',  'Gus Guard',  'e2x',  'e2@x.test', 'active', true, false, 26000, 'aaaaaaaa-0000-0000-0000-000000000001'),
  (t30.u('e3'), '11111111-1111-1111-1111-111111111111', 'employee',  'Fred Forgot','e3x',  'e3@x.test', 'active', true, false, 26000, 'aaaaaaaa-0000-0000-0000-000000000001'),
  (t30.u('e4'), '11111111-1111-1111-1111-111111111111', 'employee',  'Fola Late-out','e4x','e4@x.test', 'active', true, false, 26000, 'aaaaaaaa-0000-0000-0000-000000000001'),
  (t30.u('e5'), '11111111-1111-1111-1111-111111111111', 'employee',  'Oli Offline','e5x',  'e5@x.test', 'active', true, false, 26000, 'aaaaaaaa-0000-0000-0000-000000000001'),
  (t30.u('e6'), '11111111-1111-1111-1111-111111111111', 'employee',  'Mo Morning', 'e6x',  'e6@x.test', 'active', true, false, 26000, 'aaaaaaaa-0000-0000-0000-000000000001'),
  (t30.u('e7'), '11111111-1111-1111-1111-111111111111', 'employee',  'Nia NoOvertime','e7x','e7@x.test','active', true, false, 26000, 'aaaaaaaa-0000-0000-0000-000000000001'),
  (t30.u('e8'), '11111111-1111-1111-1111-111111111111', 'employee',  'Sam Switch', 'e8x',  'e8@x.test', 'active', true, false, 26000, 'aaaaaaaa-0000-0000-0000-000000000001'),
  (t30.u('e9'), '11111111-1111-1111-1111-111111111111', 'employee',  'Hana Holiday','e9x', 'e9@x.test', 'active', true, false, 26000, 'aaaaaaaa-0000-0000-0000-000000000001'),
  (t30.u('ea'), '11111111-1111-1111-1111-111111111111', 'employee',  'Cleo Closure','eax', 'ea@x.test', 'active', true, false, 26000, 'aaaaaaaa-0000-0000-0000-000000000001'),
  (t30.u('eb'), '11111111-1111-1111-1111-111111111111', 'employee',  'Xavi Exempt','ebx',  'eb@x.test', 'active', true, false, 26000, 'aaaaaaaa-0000-0000-0000-000000000001'),
  (t30.u('b1'), '22222222-2222-2222-2222-222222222222', 'org_admin', 'Bob Admin',  'boby', 'bob@y.test', 'active', true, false, null,  null),
  (t30.u('f1'), '22222222-2222-2222-2222-222222222222', 'employee',  'Fay Other',  'f1y',  'f1@y.test', 'active', true, false, 26000, 'bbbbbbbb-0000-0000-0000-000000000001');

insert into public.public_holidays (organization_id, name, holiday_date) values
  ('11111111-1111-1111-1111-111111111111', 'Test Holiday', '2026-03-12');

-- ---------------------------------------------------------------- defaults: overtime is OFF until configured
select t30.eq('default: overtime rate is 0 (off)',
  (select trim_scale(overtime_rate_per_hour_kes)::text from public.organization_settings where organization_id = '11111111-1111-1111-1111-111111111111'), '0');
select t30.eq('default: daily maximum is 6 hours',
  (select trim_scale(overtime_max_hours_per_day)::text from public.organization_settings where organization_id = '11111111-1111-1111-1111-111111111111'), '6');
select t30.eq('default: no location has an overtime start time',
  (select count(*)::text from public.work_locations where overtime_start_time is not null), '0');

-- Someone clocked in at 08:00 on 10 Mar and still there at 21:15: nothing happens while it is off.
select t30.ev('e1', 'clock_in', '2026-03-10 08:00+03');
select t30.eq('off by default: the job opens nothing',
  t30.run('2026-03-10 21:15+03')::text, '{"opened": 0, "flagged": 0, "cancelled": 0, "completed": 0}');

-- ---------------------------------------------------------------- the pure rules (mirrored in src/lib/overtime/calc.ts)
select t30.eq('pay: 70 min at 500/hr = 583.33 -> 583 (nearest, not up)', public.overtime_calc_amount(70, 500)::text, '583');
select t30.eq('pay: 1 min at 500/hr = 8.33 -> 8',                      public.overtime_calc_amount(1, 500)::text, '8');
select t30.eq('pay: exactly half a shilling rounds up (5 min at 6/hr)',  public.overtime_calc_amount(5, 6)::text, '1');
select t30.eq('pay: 90 min at 500/hr = 750',                            public.overtime_calc_amount(90, 500)::text, '750');
select t30.eq('pay: nothing for 0 minutes or a 0 rate',                 public.overtime_calc_amount(0, 500)::text || '/' || public.overtime_calc_amount(60, 0)::text, '0/0');
select t30.eq('duration: 45 / 60 / 90 / 125 / 120 minutes',
  concat_ws(' | ', public.overtime_duration_text(45), public.overtime_duration_text(60), public.overtime_duration_text(90),
            public.overtime_duration_text(125), public.overtime_duration_text(120)),
  '45 min | 1 hr | 1 hr 30 min | 2 hrs 5 min | 2 hrs');

-- ---------------------------------------------------------------- settings (audited, validated, admin-only)
select t30.as_user('e1');
select t30.raises('an employee cannot change the overtime rate',
  $q$select public.update_overtime_settings(500, 6)$q$, 'Only an administrator');
select t30.raises('an employee cannot set a location''s overtime start',
  $q$select public.set_location_overtime_start('aaaaaaaa-0000-0000-0000-000000000001', '21:00')$q$, 'Only an administrator');

select t30.as_user('a1');
select t30.raises('a negative rate is refused',  $q$select public.update_overtime_settings(-1, 6)$q$, 'between KES 0');
select t30.raises('a daily maximum over 12 hours is refused', $q$select public.update_overtime_settings(500, 13)$q$, 'at most 12');
select t30.raises('a zero daily maximum is refused', $q$select public.update_overtime_settings(500, 0)$q$, 'more than 0');
select public.update_overtime_settings(500, 6);
select t30.eq('the rate is saved', (select trim_scale(overtime_rate_per_hour_kes)::text from public.organization_settings where organization_id = '11111111-1111-1111-1111-111111111111'), '500');
select t30.eq('settings change is audited with before and after',
  (select (metadata ->> 'rate_before') || '->' || (metadata ->> 'rate_after') from public.audit_log where action = 'overtime_settings_updated'), '0.00->500.00');

select t30.eq('rate on but no site start time: still nothing opens',
  (t30.run('2026-03-10 21:15+03') ->> 'opened'), '0');
select public.set_location_overtime_start('aaaaaaaa-0000-0000-0000-000000000001', '21:00');
select t30.eq('the location start time is saved', (select overtime_start_time::text from public.work_locations where id = 'aaaaaaaa-0000-0000-0000-000000000001'), '21:00:00');
select t30.eq('the location change is audited', (select count(*)::text from public.audit_log where action = 'overtime_start_updated'), '1');
select t30.raises('another organisation''s location cannot be edited',
  $q$select public.set_location_overtime_start('bbbbbbbb-0000-0000-0000-000000000001', '20:00')$q$, 'Work location not found');

-- ---------------------------------------------------------------- the main flow (Jane, Tue 10 Mar, in since 08:00)
select t30.eq('before the start time: nothing opens (20:50)', (t30.run('2026-03-10 20:50+03') ->> 'opened'), '0');
select t30.eq('past the start time: exactly one record opens (21:15)', (t30.run('2026-03-10 21:15+03') ->> 'opened'), '1');
select t30.eq('record is open, dated 10 Mar',  t30.rec_col('e1', '2026-03-10', 'status') || ' ' || t30.rec_col('e1', '2026-03-10', 'work_date'), 'open 2026-03-10');
select t30.eq('pay counts from the start time (clocked in earlier)',
  (select to_char(counted_from at time zone 'Africa/Nairobi', 'HH24:MI') from public.overtime_records where id = t30.rec('e1', '2026-03-10')), '21:00');
select t30.eq('Ann (org admin) got exactly one notice', t30.notices('a1', 'overtime_pending'), '1');
select t30.eq('Hal (HR admin) got exactly one notice',  t30.notices('a2', 'overtime_pending'), '1');
select t30.eq('the notice names her and the time',
  (select body from public.notifications where profile_id = t30.u('a1') and type = 'overtime_pending'),
  'Jane Wanjiru is still clocked in past 21:00 (HQ).');
select t30.eq('the employee is not told yet', t30.notices('e1', 'overtime_pending'), '0');

select t30.eq('re-running the job opens nothing more (21:30)', (t30.run('2026-03-10 21:30+03') ->> 'opened'), '0');
select t30.eq('...and sends no second notice', t30.notices('a1', 'overtime_pending'), '1');
select t30.eq('...even after midnight (00:30) it is still the same evening', (t30.run('2026-03-11 00:30+03') ->> 'opened'), '0');

select t30.raises('cannot approve while the employee is still clocked in',
  format($q$select public.approve_overtime(%L)$q$, t30.rec('e1', '2026-03-10')), 'not clocked out yet');

select t30.ev('e1', 'clock_out', '2026-03-10 22:30+03');
select t30.eq('clock-out completes the record (22:45)', (t30.run('2026-03-10 22:45+03') ->> 'completed'), '1');
select t30.eq('status pending, 90 minutes, ended 22:30',
  t30.rec_col('e1', '2026-03-10', 'status') || ' ' || t30.rec_col('e1', '2026-03-10', 'minutes_worked'), 'pending 90');
select t30.eq('completing again changes nothing (23:00)', t30.run('2026-03-10 23:00+03')::text, '{"opened": 0, "flagged": 0, "cancelled": 0, "completed": 0}');

-- approval
select t30.raises('rejecting needs a reason', format($q$select public.reject_overtime(%L, '  ')$q$, t30.rec('e1', '2026-03-10')), 'reason is required');
select public.approve_overtime(t30.rec('e1', '2026-03-10')) as ok \gset
select t30.eq('90 min at KES 500/hr = KES 750', t30.rec_col('e1', '2026-03-10', 'amount'), '750.00');
select t30.eq('paid in the March pay period', t30.rec_col('e1', '2026-03-10', 'pay_period'), '2026-03');
select t30.eq('the rate in force is frozen on the row', t30.rec_col('e1', '2026-03-10', 'rate_per_hour'), '500.00');
select t30.eq('status approved, not capped', t30.rec_col('e1', '2026-03-10', 'status') || ' ' || t30.rec_col('e1', '2026-03-10', 'capped'), 'approved false');
select t30.eq('employee told, with duration, amount and month',
  (select body from public.notifications where profile_id = t30.u('e1') and type = 'overtime_approved'),
  'Your overtime on 10 Mar (1 hr 30 min) was approved: KES 750.00 added to your March pay.');
select t30.eq('approval is audited', (select (metadata ->> 'amount') from public.audit_log where action = 'overtime_approved'), '750');
select t30.raises('approving twice is refused', format($q$select public.approve_overtime(%L)$q$, t30.rec('e1', '2026-03-10')), 'already been decided');

-- later rate change does not reinterpret the approved row
select public.update_overtime_settings(600, 6);
select t30.eq('a later rate change leaves the approved amount alone', t30.rec_col('e1', '2026-03-10', 'amount'), '750.00');
select public.update_overtime_settings(500, 6);

-- ---------------------------------------------------------------- the ledger cannot be edited around the RPCs
select t30.raises('direct amount edit is blocked',
  format($q$update public.overtime_records set amount = 99999 where id = %L$q$, t30.rec('e1', '2026-03-10')), 'cannot be edited');
select t30.raises('a decided record cannot change status',
  format($q$update public.overtime_records set status = 'pending' where id = %L$q$, t30.rec('e1', '2026-03-10')), 'cannot change status');

-- ---------------------------------------------------------------- rounding to the nearest shilling + clock-in AFTER the start time
-- Gus clocks in at 22:00 (after the 21:00 start) and out at 23:20 -> counted from 22:00, 80 min -> 666.67 -> 667
select t30.ev('e2', 'clock_in', '2026-03-10 22:00+03');
select t30.run('2026-03-10 22:10+03');
select t30.eq('clock-in after the start: pay counts from the clock-in',
  (select to_char(counted_from at time zone 'Africa/Nairobi', 'HH24:MI') from public.overtime_records where id = t30.rec('e2', '2026-03-10')), '22:00');
select t30.ev('e2', 'clock_out', '2026-03-10 23:20+03');
select t30.run('2026-03-10 23:30+03');
select t30.eq('80 minutes pending', t30.rec_col('e2', '2026-03-10', 'minutes_worked'), '80');
select public.approve_overtime(t30.rec('e2', '2026-03-10'));
select t30.eq('80 min at KES 500/hr = 666.67, rounded to KES 667', t30.rec_col('e2', '2026-03-10', 'amount'), '667.00');
select t30.eq('...and the notice says 1 hr 20 min', (select body from public.notifications where profile_id = t30.u('e2') and type = 'overtime_approved'),
  'Your overtime on 10 Mar (1 hr 20 min) was approved: KES 667.00 added to your March pay.');

-- ---------------------------------------------------------------- rejection
select t30.ev('e4', 'clock_in', '2026-03-10 08:30+03');
select t30.run('2026-03-10 21:20+03');
select t30.ev('e4', 'clock_out', '2026-03-10 21:50+03');
select t30.run('2026-03-10 22:00+03');
select public.reject_overtime(t30.rec('e4', '2026-03-10'), 'Not authorised by the shift lead');
select t30.eq('rejected record pays nothing', t30.rec_col('e4', '2026-03-10', 'status') || ' [' || coalesce(t30.rec_col('e4', '2026-03-10', 'amount'), 'null') || ']', 'rejected [null]');
select t30.eq('employee told why', (select body from public.notifications where profile_id = t30.u('e4') and type = 'overtime_rejected'),
  'Your overtime on 10 Mar was not approved: Not authorised by the shift lead');
select t30.raises('a rejected record cannot be approved', format($q$select public.approve_overtime(%L)$q$, t30.rec('e4', '2026-03-10')), 'already been decided');

-- ---------------------------------------------------------------- forgotten clock-out (Fred, Wed 11 Mar, in at 08:00, never out)
select t30.ev('e3', 'clock_in', '2026-03-11 08:00+03');
select t30.eq('Fred opens at 21:05', (t30.run('2026-03-11 21:05+03') ->> 'opened'), '1');
select t30.eq('not flagged before the cut-off (02:55 = 5h55m after 21:00)', (t30.run('2026-03-12 02:55+03') ->> 'flagged'), '0');
select t30.eq('flagged once the 6-hour maximum has passed (03:05)', (t30.run('2026-03-12 03:05+03') ->> 'flagged'), '1');
select t30.eq('the flag is set', t30.rec_col('e3', '2026-03-11', 'no_clock_out'), 'true');
select t30.eq('flagging twice does nothing', (t30.run('2026-03-12 03:20+03') ->> 'flagged'), '0');
select t30.raises('a no-clock-out record needs a real end time',
  format($q$select public.approve_overtime(%L)$q$, t30.rec('e3', '2026-03-11')), 'enter the real end time');
select t30.raises('a corrected end time needs a reason',
  format($q$select public.approve_overtime(%L, '2026-03-11 23:00+03')$q$, t30.rec('e3', '2026-03-11')), 'reason is required when you correct');
select t30.raises('the end time cannot be before overtime began',
  format($q$select public.approve_overtime(%L, '2026-03-11 20:00+03', 'Left at 8')$q$, t30.rec('e3', '2026-03-11')), 'must be after overtime started (21:00)');
select t30.raises('the end time cannot be in the future',
  format($q$select public.approve_overtime(%L, now() + interval '1 day', 'oops')$q$, t30.rec('e3', '2026-03-11')), 'cannot be in the future');
select t30.raises('the end time cannot be a day after',
  format($q$select public.approve_overtime(%L, '2026-03-12 22:00+03', 'oops')$q$, t30.rec('e3', '2026-03-11')), 'more than 24 hours');
select public.approve_overtime(t30.rec('e3', '2026-03-11'), '2026-03-11 23:00+03', 'Guard confirmed he left at 23:00');
select t30.eq('corrected: 120 minutes at KES 500/hr = KES 1,000', t30.rec_col('e3', '2026-03-11', 'amount'), '1000.00');
select t30.eq('the correction and its reason are kept',
  to_char((select corrected_end_at from public.overtime_records where id = t30.rec('e3', '2026-03-11')) at time zone 'Africa/Nairobi', 'HH24:MI')
  || ' / ' || t30.rec_col('e3', '2026-03-11', 'decision_reason'), '23:00 / Guard confirmed he left at 23:00');
select t30.eq('the audit entry shows the original (no) clock-out and the correction',
  (select (metadata ->> 'recorded_end_at') is null and (metadata ->> 'corrected_end_at') is not null
   from public.audit_log where action = 'overtime_approved' and target_id = t30.rec('e3', '2026-03-11')), 'true');

-- A forgotten clock-out must not open a new record every night.
select t30.run('2026-03-12 21:15+03');
select t30.run('2026-03-13 21:15+03');
select t30.eq('Fred still has exactly one record after two more evenings', (select count(*)::text from public.overtime_records where employee_id = t30.u('e3')), '1');

-- ---------------------------------------------------------------- Sam (Wed 18 Mar) is used for the off switches and the daily cap
select t30.ev('e8', 'clock_in', '2026-03-18 08:00+03');

-- ---------------------------------------------------------------- off switches (Sam, Wed 18 Mar, in since 08:00)
select public.update_overtime_settings(0, 6);
select t30.eq('rate 0 switches the job off', (t30.run('2026-03-18 21:15+03') ->> 'opened'), '0');
select public.update_overtime_settings(500, 6);
select public.set_location_overtime_start('aaaaaaaa-0000-0000-0000-000000000001', null);
select t30.eq('no site start time switches the site off', (t30.run('2026-03-18 21:15+03') ->> 'opened'), '0');
select public.set_location_overtime_start('aaaaaaaa-0000-0000-0000-000000000001', '21:00');
select t30.eq('switched back on, the same moment now opens it', (t30.run('2026-03-18 21:15+03') ->> 'opened'), '1');

-- the cap, on Sam's record: forgotten clock-out, real end 06:30 next morning = 9.5 hours past 21:00
select t30.run('2026-03-19 03:30+03');
select public.approve_overtime(t30.rec('e8', '2026-03-18'), '2026-03-19 06:30+03', 'Confirmed by the night supervisor');
select t30.eq('9.5 hours worked, only 6 are paid (capped)',
  t30.rec_col('e8', '2026-03-18', 'paid_minutes') || ' ' || t30.rec_col('e8', '2026-03-18', 'capped') || ' ' || t30.rec_col('e8', '2026-03-18', 'amount'), '360 true 3000.00');
select t30.eq('the full minutes worked are still recorded in the audit entry',
  (select metadata ->> 'minutes_worked' from public.audit_log where action = 'overtime_approved' and target_id = t30.rec('e8', '2026-03-18')), '570');

-- ---------------------------------------------------------------- a late clock-out for a flagged record still needs a real end time
select t30.ev('e9', 'clock_in', '2026-03-19 08:00+03');
select t30.run('2026-03-19 21:15+03');
select t30.run('2026-03-20 03:15+03');
select t30.ev('e9', 'clock_out', '2026-03-20 08:00+03');
select t30.run('2026-03-20 08:05+03');
select t30.eq('clocked out next morning: completed but still flagged',
  t30.rec_col('e9', '2026-03-19', 'status') || ' ' || t30.rec_col('e9', '2026-03-19', 'no_clock_out'), 'pending true');
select t30.raises('a flagged record needs a real end time even after a late clock-out',
  format($q$select public.approve_overtime(%L)$q$, t30.rec('e9', '2026-03-19')), 'enter the real end time');
select public.reject_overtime(t30.rec('e9', '2026-03-19'), 'Left at 17:00, forgot to clock out');

-- ---------------------------------------------------------------- false alarm: an offline clock-out syncs late (Oli)
select t30.ev('e5', 'clock_in', '2026-03-10 08:00+03');
select t30.run('2026-03-10 21:10+03');
select t30.eq('Oli looks like she is still in, so a record opens', t30.rec_col('e5', '2026-03-10', 'status'), 'open');
-- her 20:00 clock-out was captured offline and only now reaches the server
select t30.ev('e5', 'clock_out', '2026-03-10 20:00+03');
select t30.eq('the job cancels it (she had already left)', (t30.run('2026-03-10 21:20+03') ->> 'cancelled'), '1');
select t30.eq('status cancelled, nothing owed', t30.rec_col('e5', '2026-03-10', 'status') || ' [' || coalesce(t30.rec_col('e5', '2026-03-10', 'amount'), 'null') || ']', 'cancelled [null]');
select t30.eq('the employee gets no notice for a system cancellation', (select count(*)::text from public.notifications where profile_id = t30.u('e5') and type like 'overtime_%'), '0');
select t30.raises('a cancelled record cannot be approved', format($q$select public.approve_overtime(%L)$q$, t30.rec('e5', '2026-03-10')), 'already been decided');

-- ---------------------------------------------------------------- a quick break does not lose the clock-out (Mo, Fri 13 Mar)
select t30.ev('e6', 'clock_in', '2026-03-13 08:00+03');
select t30.run('2026-03-13 21:10+03');
select t30.ev('e6', 'clock_out', '2026-03-13 22:00+03');
select t30.ev('e6', 'clock_in',  '2026-03-13 22:10+03');   -- back in before the 22:15 run
select t30.run('2026-03-13 22:15+03');
select t30.eq('the first clock-out after the start ends it: 60 minutes', t30.rec_col('e6', '2026-03-13', 'minutes_worked'), '60');

-- ---------------------------------------------------------------- an ordinary morning does not open last night
select t30.ev('e7', 'clock_in', '2026-03-11 08:30+03');
select t30.run('2026-03-11 09:00+03');
select t30.eq('a normal morning clock-in opens nothing for the previous evening',
  (select count(*)::text from public.overtime_records where employee_id = t30.u('e7')), '0');

-- ---------------------------------------------------------------- holidays and closures: no overtime
-- Thu 12 Mar is a public holiday.
select t30.ev('e9', 'clock_in', '2026-03-12 08:00+03');
select t30.eq('public holiday: no record', (t30.run('2026-03-12 21:15+03') ->> 'opened'), '0');
select t30.eq('public holiday: still none for that employee', (select count(*)::text from public.overtime_records where employee_id = t30.u('e9') and work_date = '2026-03-12'), '0');

-- Closure 16-17 Mar; Xavi is exempt (must work), Cleo is not.
select t30.as_user('a1');
select public.create_company_closure('Test shutdown', '2026-03-16', '2026-03-17', array[t30.u('eb')]::uuid[], 'Closure for the overtime test') as c \gset
select t30.ev('ea', 'clock_in', '2026-03-16 08:00+03');
select t30.ev('eb', 'clock_in', '2026-03-16 08:00+03');
select t30.run('2026-03-16 21:15+03');
select t30.eq('closure day: no record for non-exempt staff', (select count(*)::text from public.overtime_records where employee_id = t30.u('ea')), '0');
select t30.eq('closure day: exempt staff still get one', (select count(*)::text from public.overtime_records where employee_id = t30.u('eb')), '1');

-- Sunday 15 Mar: a rest day for a Mon-Sat work week. Time worked is time worked.
select t30.ev('e2', 'clock_in', '2026-03-15 08:00+03');
select t30.eq('rest day (Sunday): a record still opens for the admin to judge', (t30.run('2026-03-15 21:15+03') ->> 'opened'), '1');

-- ---------------------------------------------------------------- reversal
select public.approve_overtime(t30.rec('e6', '2026-03-13'));
select t30.eq('Mo: 60 min = KES 500', t30.rec_col('e6', '2026-03-13', 'amount'), '500.00');
select t30.raises('reversing needs a reason', format($q$select public.reverse_overtime(%L, '')$q$, t30.rec('e6', '2026-03-13')), 'reason is required');
select public.reverse_overtime(t30.rec('e6', '2026-03-13'), 'Approved against the wrong person');
select t30.eq('reversed', t30.rec_col('e6', '2026-03-13', 'is_reversed'), 'true');
select t30.eq('the row is kept, with its amount', t30.rec_col('e6', '2026-03-13', 'amount'), '500.00');
select t30.eq('employee told it was reversed', (select body from public.notifications where profile_id = t30.u('e6') and type = 'overtime_reversed'),
  'The KES 500.00 overtime for 13 Mar was reversed: Approved against the wrong person.');
select t30.raises('reversing twice is refused', format($q$select public.reverse_overtime(%L, 'again')$q$, t30.rec('e6', '2026-03-13')), 'already reversed');
select t30.raises('a pending record cannot be reversed', format($q$select public.reverse_overtime(%L, 'nope')$q$, t30.rec('eb', '2026-03-16')), 'Only approved overtime');
select t30.raises('cannot be un-reversed',
  format($q$update public.overtime_records set is_reversed = false where id = %L$q$, t30.rec('e6', '2026-03-13')), 'un-reversed');
select t30.eq('reversal is audited', (select count(*)::text from public.audit_log where action = 'overtime_reversed'), '1');

-- ---------------------------------------------------------------- RLS and tenancy
select t30.as_user('e1');
set local role authenticated;
select t30.eq('an employee sees only their own overtime', (select count(*)::text from public.overtime_records where employee_id <> t30.u('e1')), '0');
select t30.eq('...and does see their own', (select count(*)::text from public.overtime_records where employee_id = t30.u('e1')), '1');
select t30.raises('an employee cannot insert a record',
  $q$insert into public.overtime_records (organization_id, employee_id, work_location_id, work_date, overtime_start_at, counted_from) values ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000e1', 'aaaaaaaa-0000-0000-0000-000000000001', '2026-03-30', now(), now())$q$,
  'row-level security');
update public.overtime_records set amount = 1 where employee_id = t30.u('e1');
reset role;
select t30.eq('an employee''s direct update changes nothing (no policy)', t30.rec_col('e1', '2026-03-10', 'amount'), '750.00');
select t30.as_user('e1');
select t30.raises('an employee cannot approve overtime', format($q$select public.approve_overtime(%L)$q$, t30.rec('eb', '2026-03-16')), 'Only an administrator');
select t30.raises('an employee cannot reject overtime', format($q$select public.reject_overtime(%L, 'x')$q$, t30.rec('eb', '2026-03-16')), 'Only an administrator');
set local role authenticated;
select t30.raises('the detector is not callable by a signed-in user', $q$select public.run_overtime_check()$q$, 'permission denied');
reset role;

select t30.as_user('b1');
set local role authenticated;
select t30.eq('another organisation''s admin sees none of it', (select count(*)::text from public.overtime_records), '0');
reset role;
select t30.raises('...and cannot approve it', format($q$select public.approve_overtime(%L)$q$, t30.rec('eb', '2026-03-16')), 'Overtime record not found');
select t30.raises('...nor reject it',  format($q$select public.reject_overtime(%L, 'x')$q$, t30.rec('eb', '2026-03-16')), 'Overtime record not found');
select t30.raises('...nor reverse it', format($q$select public.reverse_overtime(%L, 'x')$q$, t30.rec('e1', '2026-03-10')), 'Overtime record not found');

-- ---------------------------------------------------------------- closed pay period
-- Mo's reversed record and Fola's rejected one must not reach the snapshot. Open a fresh pending record for Jane on the 31st.
select t30.ev('e1', 'clock_in', '2026-03-31 08:00+03');
select t30.run('2026-03-31 21:10+03');
select t30.ev('e1', 'clock_out', '2026-03-31 22:00+03');
select t30.run('2026-03-31 22:10+03');
select t30.eq('Jane has a pending 60-minute record on the 31st', t30.rec_col('e1', '2026-03-31', 'status') || ' ' || t30.rec_col('e1', '2026-03-31', 'minutes_worked'), 'pending 60');

select t30.as_user('a1');
select public.close_pay_period('2026-03') as closed \gset
-- approved & not reversed in March: Jane 750, Gus 667, Fred 1000, Sam 3000 = 5417
select t30.eq('closing reports the overtime total', (:'closed'::jsonb ->> 'total_overtime'), '5417.00');
select t30.eq('Jane''s snapshot: overtime 750 in one line', (select total_overtime::text || ' ' || overtime_count from public.pay_period_entries where employee_id = t30.u('e1') and period = '2026-03'), '750.00 1');
select t30.eq('Jane''s net pay = base + overtime - deductions', (select net_pay::text from public.pay_period_entries where employee_id = t30.u('e1') and period = '2026-03'), '26750.00');
select t30.eq('the snapshot line carries minutes and amount',
  (select (overtime_lines -> 0 ->> 'minutes') || ' ' || (overtime_lines -> 0 ->> 'amount') from public.pay_period_entries where employee_id = t30.u('e1') and period = '2026-03'), '90 750.00');
select t30.eq('a reversed record is not in the snapshot', (select total_overtime::text from public.pay_period_entries where employee_id = t30.u('e6') and period = '2026-03'), '0.00');
select t30.eq('a rejected record is not in the snapshot', (select total_overtime::text from public.pay_period_entries where employee_id = t30.u('e4') and period = '2026-03'), '0.00');
select t30.eq('Sam''s snapshot carries the capped amount', (select total_overtime::text from public.pay_period_entries where employee_id = t30.u('e8') and period = '2026-03'), '3000.00');
select t30.eq('the pay summary mentions overtime when there is some',
  (select body from public.notifications where profile_id = t30.u('e1') and type = 'pay_summary'),
  'March 2026: +KES 0.00 bonuses, +KES 750.00 overtime, -KES 0.00 deductions, net KES 26,750.00.');
select t30.eq('...and is unchanged when there is none',
  (select body from public.notifications where profile_id = t30.u('e7') and type = 'pay_summary'),
  'March 2026: +KES 0.00 bonuses, -KES 0.00 deductions, net KES 26,000.00.');

select t30.raises('a closed period refuses approval',
  format($q$select public.approve_overtime(%L)$q$, t30.rec('e1', '2026-03-31')), 'Pay period 2026-03 is closed');
select t30.raises('a closed period refuses a reversal',
  format($q$select public.reverse_overtime(%L, 'Wrong')$q$, t30.rec('e1', '2026-03-10')), 'Pay period 2026-03 is closed');
select t30.eq('...and the refused reversal left the amount in place', t30.rec_col('e1', '2026-03-10', 'is_reversed'), 'false');
-- rejecting adds no pay, so it is allowed even in a closed month
select public.reject_overtime(t30.rec('eb', '2026-03-16'), 'Not needed after all');
select t30.eq('rejecting (no pay effect) is allowed in a closed month', t30.rec_col('eb', '2026-03-16', 'status'), 'rejected');

select public.reopen_pay_period('2026-03', 'Late overtime approval for the 31st');
select public.approve_overtime(t30.rec('e1', '2026-03-31'));
select t30.eq('after reopening, approval works: 60 min = KES 500', t30.rec_col('e1', '2026-03-31', 'amount'), '500.00');
select public.close_pay_period('2026-03') as closed2 \gset
select t30.eq('re-closing includes it', (:'closed2'::jsonb ->> 'total_overtime'), '5917.00');
select t30.eq('Jane now has two overtime lines totalling 1,250',
  (select total_overtime::text || ' ' || overtime_count from public.pay_period_entries where employee_id = t30.u('e1') and period = '2026-03'), '1250.00 2');
select t30.eq('Jane''s net pay follows', (select net_pay::text from public.pay_period_entries where employee_id = t30.u('e1') and period = '2026-03'), '27250.00');

-- ---------------------------------------------------------------- the shared rule is the one in use, and day-close is untouched
select t30.eq('run_day_close still has its 0028 body (no overtime logic crept in)',
  (select position('overtime' in pg_get_functiondef('public.run_day_close(date)'::regprocedure)) = 0)::text, 'true');
select t30.eq('overtime asks the shared non-deductible-day rule',
  (select position('non_deductible_day_reason' in pg_get_functiondef('public.run_overtime_check(timestamptz, uuid)'::regprocedure)) > 0)::text, 'true');

do $$ begin raise notice 'ALL PHASE 30 TESTS PASSED'; end $$;
rollback;
