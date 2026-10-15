-- supabase/tests/phase31_clock_time.test.sql
--
-- Phase 31 tests (plain SQL). Run against a database migrated through 0032:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/phase31_clock_time.test.sql
-- One transaction, ROLLED BACK. Never run against production.
--
-- Covers: the server clock beating a wrong / tampered phone clock, device-clock
-- skew flagging, bounds-checked offline-queued taps, idempotent retries, the
-- double-tap guard, lateness driven by the effective time, privileges, and that
-- the trusted-time legacy wrapper still behaves as before.
--
-- These tests use the REAL database clock (the whole point is that it decides),
-- so assertions about "now" allow a few seconds of slack.

begin;

create schema t31;
create function t31.eq(p_label text, p_actual text, p_expected text) returns void language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'FAIL: % (expected %, got %)', p_label, p_expected, p_actual;
  end if;
  raise notice 'pass: %', p_label;
end $$;
create function t31.near(p_label text, p_actual timestamptz, p_expected timestamptz, p_secs numeric) returns void language plpgsql as $$
begin
  if p_actual is null or abs(extract(epoch from (p_actual - p_expected))) > p_secs then
    raise exception 'FAIL: % (expected within %s of %, got %)', p_label, p_secs, p_expected, p_actual;
  end if;
  raise notice 'pass: %', p_label;
end $$;
create function t31.as_user(p_id text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', ('00000000-0000-0000-0000-0000000000' || p_id), true)
$$;
create function t31.events(p_id text) returns bigint language sql as $$
  select count(*) from public.attendance_events where employee_id = ('00000000-0000-0000-0000-0000000000' || p_id)::uuid
$$;

-- ---------------------------------------------------------------- fixtures
insert into auth.users (id, email)
select ('00000000-0000-0000-0000-0000000000' || id)::uuid, email from (values
  ('e1','e1@c.test'),('e2','e2@c.test'),('e3','e3@c.test'),('e4','e4@c.test'),('e5','e5@c.test'),('e6','e6@c.test'),('e7','e7@c.test')
) v(id, email);

insert into public.organizations (id, name) values ('33333333-3333-3333-3333-333333333333', 'Org C');

-- HQ: start 00:00, no grace  => any live tap that really happens "now" is late.
-- A phone claiming a small-hours time would look on time if it were trusted.
insert into public.work_locations (id, organization_id, name, latitude, longitude, start_time, grace_period_minutes)
values ('cccccccc-0000-0000-0000-000000000001', '33333333-3333-3333-3333-333333333333', 'HQ', -1.28, 36.82, '00:00', 0);

-- Offline site: start time is set per test to the claimed local time.
insert into public.work_locations (id, organization_id, name, latitude, longitude, start_time, grace_period_minutes)
values ('cccccccc-0000-0000-0000-000000000002', '33333333-3333-3333-3333-333333333333', 'Site', -1.28, 36.82, '00:00', 10);

insert into public.profiles (id, organization_id, role, full_name, username, email, status, profile_completed, must_change_password, base_salary, work_location_id)
select ('00000000-0000-0000-0000-0000000000' || id)::uuid, '33333333-3333-3333-3333-333333333333', 'employee', name, uname, email, 'active', true, false, 26000, loc::uuid
from (values
  ('e1','Eve Skew','e1c','e1@c.test','cccccccc-0000-0000-0000-000000000001'),
  ('e2','Eli Future','e2c','e2@c.test','cccccccc-0000-0000-0000-000000000001'),
  ('e3','Eva Offline','e3c','e3@c.test','cccccccc-0000-0000-0000-000000000002'),
  ('e4','Ed Future Q','e4c','e4@c.test','cccccccc-0000-0000-0000-000000000001'),
  ('e5','Ema Old Q','e5c','e5@c.test','cccccccc-0000-0000-0000-000000000001'),
  ('e6','Eno Honest','e6c','e6@c.test','cccccccc-0000-0000-0000-000000000001'),
  ('e7','Eko Far','e7c','e7@c.test','cccccccc-0000-0000-0000-000000000001')
) v(id, name, uname, email, loc);

-- ---------------------------------------------------------------- 1. phone clock days behind, claims "on time"
select t31.as_user('e1');
select public.record_clock_event_v2('clock_in', now() - interval '3 days', -1.28, 36.82, 5, 'aaaaaaaa-0000-0000-0000-000000000001') as r \gset
select t31.eq('behind-clock tap succeeds', :'r'::jsonb ->> 'success', 'true');
select t31.near('recorded time is the SERVER time, not the phone time', (:'r'::jsonb ->> 'recorded_at')::timestamptz, clock_timestamp(), 5);
select t31.eq('source is server', :'r'::jsonb ->> 'time_source', 'server');
select t31.eq('lateness is judged on server time (start 00:00, no grace => late)', :'r'::jsonb ->> 'status', 'late');
select t31.eq('flagged as device clock skew',
  (select time_flag_reason from public.attendance_events where employee_id = '00000000-0000-0000-0000-0000000000e1'), 'device_clock_skew');
select t31.eq('skew is about -3 days',
  (select (abs(clock_skew_seconds + 259200) < 10)::text from public.attendance_events where employee_id = '00000000-0000-0000-0000-0000000000e1'), 'true');
select t31.near('the phone time is kept for audit',
  (select device_reported_at from public.attendance_events where employee_id = '00000000-0000-0000-0000-0000000000e1'), now() - interval '3 days', 5);
select t31.near('first_clock_in_at is the server time',
  (select first_clock_in_at from public.attendance_days where employee_id = '00000000-0000-0000-0000-0000000000e1'), clock_timestamp(), 5);
select t31.eq('work_date is the Nairobi date of the server time',
  (select work_date::text from public.attendance_days where employee_id = '00000000-0000-0000-0000-0000000000e1'),
  ((clock_timestamp() at time zone 'Africa/Nairobi')::date)::text);

-- ---------------------------------------------------------------- 2. idempotent retry of the same tap
select public.record_clock_event_v2('clock_in', now() - interval '3 days', -1.28, 36.82, 5, 'aaaaaaaa-0000-0000-0000-000000000001') as r2 \gset
select t31.eq('retry of the same attempt reports duplicate', :'r2'::jsonb ->> 'duplicate', 'true');
select t31.eq('retry returns the same event', :'r2'::jsonb ->> 'event_id', :'r'::jsonb ->> 'event_id');
select t31.eq('retry inserted nothing', t31.events('e1')::text, '1');
select t31.eq('retry still reports the day status', :'r2'::jsonb ->> 'status', 'late');

-- ---------------------------------------------------------------- 3. accidental double-tap (new attempt id, same type)
select public.record_clock_event_v2('clock_in', now(), -1.28, 36.82, 5, 'aaaaaaaa-0000-0000-0000-000000000002') as r3 \gset
select t31.eq('double-tap returns the first event', :'r3'::jsonb ->> 'event_id', :'r'::jsonb ->> 'event_id');
select t31.eq('double-tap flagged duplicate', :'r3'::jsonb ->> 'duplicate', 'true');
select t31.eq('double-tap inserted nothing', t31.events('e1')::text, '1');

-- ---------------------------------------------------------------- 4. a clock-out right after is a different event and IS recorded
select public.record_clock_event_v2('clock_out', now(), -1.28, 36.82, 5, 'aaaaaaaa-0000-0000-0000-000000000003') as r4 \gset
select t31.eq('clock-out recorded', :'r4'::jsonb ->> 'success', 'true');
select t31.eq('clock-out is not a duplicate', coalesce(:'r4'::jsonb ->> 'duplicate', 'false'), 'false');
select t31.eq('clock-out has no lateness status', coalesce(:'r4'::jsonb ->> 'status', 'null'), 'null');
select t31.eq('two events now', t31.events('e1')::text, '2');
select t31.eq('clock-out time is the server time',
  (abs(extract(epoch from ((:'r4'::jsonb ->> 'recorded_at')::timestamptz - clock_timestamp()))) < 5)::text, 'true');

-- ---------------------------------------------------------------- 5. phone clock ahead (claims the future)
select t31.as_user('e2');
select public.record_clock_event_v2('clock_in', now() + interval '1 day', -1.28, 36.82, 5) as r5 \gset
select t31.near('future phone clock is ignored', (:'r5'::jsonb ->> 'recorded_at')::timestamptz, clock_timestamp(), 5);
select t31.eq('flagged as skew',
  (select time_flag_reason from public.attendance_events where employee_id = '00000000-0000-0000-0000-0000000000e2'), 'device_clock_skew');
select t31.eq('skew is positive for a phone that is ahead',
  (select (clock_skew_seconds > 86000)::text from public.attendance_events where employee_id = '00000000-0000-0000-0000-0000000000e2'), 'true');

-- ---------------------------------------------------------------- 6. accurate phone clock: not flagged
select t31.as_user('e6');
select public.record_clock_event_v2('clock_in', clock_timestamp(), -1.28, 36.82, 5) as r6 \gset
select t31.eq('accurate clock: server source', :'r6'::jsonb ->> 'time_source', 'server');
select t31.eq('accurate clock: not flagged', :'r6'::jsonb ->> 'time_flagged', 'false');
select t31.eq('accurate clock: no flag reason stored',
  coalesce((select time_flag_reason from public.attendance_events where employee_id = '00000000-0000-0000-0000-0000000000e6'), 'null'), 'null');

-- ---------------------------------------------------------------- 7. genuine offline-queued tap keeps its (bounded) device time
-- Site starts at the claimed local time, so the claimed tap is on time. Judged at
-- receipt (2h later) it would be late - the assertion proves the claimed time is used.
select now() - interval '2 hours' as claimed \gset
select (:'claimed'::timestamptz at time zone 'Africa/Nairobi')::time as claimed_local \gset
update public.work_locations set start_time = :'claimed_local'::time where id = 'cccccccc-0000-0000-0000-000000000002';
select t31.as_user('e3');
select public.record_clock_event_v2('clock_in', :'claimed'::timestamptz, -1.28, 36.82, 5, 'bbbbbbbb-0000-0000-0000-000000000001', true) as r7 \gset
select t31.eq('offline tap succeeds', :'r7'::jsonb ->> 'success', 'true');
select t31.eq('offline tap source', :'r7'::jsonb ->> 'time_source', 'device_offline');
select t31.near('offline tap keeps the device time', (:'r7'::jsonb ->> 'recorded_at')::timestamptz, :'claimed'::timestamptz, 1);
select t31.eq('offline tap is classified on the claimed time (on time)', :'r7'::jsonb ->> 'status', 'on_time');
select t31.eq('offline tap is flagged for review',
  (select time_flag_reason from public.attendance_events where employee_id = '00000000-0000-0000-0000-0000000000e3' and event_type = 'clock_in'), 'offline_queued');
select t31.near('first_clock_in_at is the claimed time',
  (select first_clock_in_at from public.attendance_days where employee_id = '00000000-0000-0000-0000-0000000000e3'), :'claimed'::timestamptz, 1);
select t31.eq('work_date is the Nairobi date of the claimed time',
  (select work_date::text from public.attendance_days where employee_id = '00000000-0000-0000-0000-0000000000e3'),
  ((:'claimed'::timestamptz at time zone 'Africa/Nairobi')::date)::text);

-- ...and the queued clock-out that follows it is accepted too, in order
select public.record_clock_event_v2('clock_out', now() - interval '1 hour', -1.28, 36.82, 5, 'bbbbbbbb-0000-0000-0000-000000000002', true) as r8 \gset
select t31.eq('queued clock-out after queued clock-in accepted', :'r8'::jsonb ->> 'time_source', 'device_offline');

-- ...but a queued claim that predates the employee's own latest event is not honoured
select public.record_clock_event_v2('clock_in', now() - interval '3 hours', -1.28, 36.82, 5, 'bbbbbbbb-0000-0000-0000-000000000003', true) as r9 \gset
select t31.eq('queued time before their latest event is rejected', :'r9'::jsonb ->> 'time_source', 'server');
select t31.eq('...and says why',
  (select time_flag_reason from public.attendance_events where attempt_id = 'bbbbbbbb-0000-0000-0000-000000000003'), 'queued_time_rejected');
select t31.eq('...but the tap is not lost', t31.events('e3')::text, '3');

-- ---------------------------------------------------------------- 8. impossible queued claims fall back to server time
select t31.as_user('e4');
select public.record_clock_event_v2('clock_in', now() + interval '1 hour', -1.28, 36.82, 5, 'cccccccc-0000-0000-0000-000000000001', true) as r10 \gset
select t31.near('queued claim from the future => server time', (:'r10'::jsonb ->> 'recorded_at')::timestamptz, clock_timestamp(), 5);
select t31.eq('...flagged queued_time_rejected',
  (select time_flag_reason from public.attendance_events where employee_id = '00000000-0000-0000-0000-0000000000e4'), 'queued_time_rejected');

select t31.as_user('e5');
select public.record_clock_event_v2('clock_in', now() - interval '30 hours', -1.28, 36.82, 5, 'cccccccc-0000-0000-0000-000000000002', true) as r11 \gset
select t31.near('queued claim older than 24h => server time', (:'r11'::jsonb ->> 'recorded_at')::timestamptz, clock_timestamp(), 5);
select t31.eq('...flagged queued_time_rejected',
  (select time_flag_reason from public.attendance_events where employee_id = '00000000-0000-0000-0000-0000000000e5'), 'queued_time_rejected');

-- ---------------------------------------------------------------- 9. a live tap can never use the offline path by accident
select t31.as_user('e7');
select public.record_clock_event_v2('clock_in', now() - interval '2 hours', 10, 10, 5) as r12 \gset
select t31.eq('outside geofence is still rejected', :'r12'::jsonb ->> 'reason', 'outside_geofence');
select t31.eq('...and nothing is stored', t31.events('e7')::text, '0');

-- ---------------------------------------------------------------- 10. identity and privileges
select set_config('request.jwt.claim.sub', '', true);
select t31.eq('no signed-in user => not_authenticated',
  public.record_clock_event_v2('clock_in', now(), -1.28, 36.82, 5) ->> 'reason', 'not_authenticated');

select t31.eq('app users CAN call the v2 function', has_function_privilege('authenticated', 'public.record_clock_event_v2(text,timestamptz,double precision,double precision,double precision,uuid,boolean)', 'execute')::text, 'true');
select t31.eq('anon cannot call the v2 function', has_function_privilege('anon', 'public.record_clock_event_v2(text,timestamptz,double precision,double precision,double precision,uuid,boolean)', 'execute')::text, 'false');
select t31.eq('app users can NOT call the trusted-time legacy function', has_function_privilege('authenticated', 'public.record_clock_event(text,timestamptz,double precision,double precision,double precision)', 'execute')::text, 'false');
select t31.eq('anon can NOT call the legacy function', has_function_privilege('anon', 'public.record_clock_event(text,timestamptz,double precision,double precision,double precision)', 'execute')::text, 'false');
select t31.eq('app users can NOT call the core', has_function_privilege('authenticated', 'public._record_clock_event_core(text,timestamptz,timestamptz,double precision,double precision,double precision,text,integer,boolean,text,uuid)', 'execute')::text, 'false');
select t31.eq('anon can NOT call server_time', has_function_privilege('anon', 'public.server_time()', 'execute')::text, 'false');

-- the definer function works when actually invoked as an authenticated role
select t31.as_user('e6');
grant usage on schema t31 to authenticated;
set local role authenticated;
select public.record_clock_event_v2('clock_out', now(), -1.28, 36.82, 5, 'dddddddd-0000-0000-0000-000000000001') as r13 \gset
select t31.eq('works as the authenticated role', :'r13'::jsonb ->> 'success', 'true');
select t31.near('server_time() is the database clock', public.server_time(), clock_timestamp(), 5);
reset role;

-- attempt ids are per employee: the same id for another employee is a different tap
select t31.as_user('e2');
select public.record_clock_event_v2('clock_out', now(), -1.28, 36.82, 5, 'dddddddd-0000-0000-0000-000000000001') as r14 \gset
select t31.eq('same attempt id for another employee is not a duplicate', coalesce(:'r14'::jsonb ->> 'duplicate', 'false'), 'false');

-- ---------------------------------------------------------------- 11. the trusted-time wrapper still behaves exactly as before
select t31.as_user('e7');
select public.record_clock_event('clock_in', '2026-03-10 06:30+00', -1.28, 36.82, 5) as r15 \gset
select t31.near('legacy wrapper honours the given time', (:'r15'::jsonb ->> 'recorded_at')::timestamptz, '2026-03-10 06:30+00'::timestamptz, 0);
select t31.eq('legacy wrapper labels the source',
  (select time_source from public.attendance_events where employee_id = '00000000-0000-0000-0000-0000000000e7'), 'device_legacy');
select t31.eq('legacy wrapper: lateness on the given time (06:30Z = 09:30 EAT, start 00:00 => late)', :'r15'::jsonb ->> 'status', 'late');

rollback;
