-- 0032_server_authoritative_clock_time.sql
-- Phase 31: accurate clock-in / clock-out times.
--
-- PROBLEM. Until now record_clock_event() classified lateness, picked the
-- work_date and stored first_clock_in_at / client_captured_at straight from
-- the timestamp the phone sent. A phone with a wrong clock (manual time,
-- wrong timezone, dead CMOS battery) or a deliberately changed clock produced
-- a wrong - and salary-affecting - record. A retried offline attempt whose
-- first response was lost also inserted the same tap twice.
--
-- FIX.
--  1. The SERVER's clock is the authority for any live (online) tap. The device
--     time is kept only as device_reported_at, with the measured skew.
--  2. A tap that sat in the offline queue (p_queued) may keep its device time,
--     but only inside strict bounds (not in the future, not older than 24h, not
--     earlier than the employee's latest event). Outside them the event is still
--     recorded - never lost - but at server receipt time. Every such event is
--     flagged so an admin can see which times are device-asserted.
--  3. Retries are idempotent (attempt_id) and an accidental double-tap
--     (same event type within 60s) returns the first event instead of a second.
--  4. attendance_events.client_captured_at KEEPS ITS NAME and now holds the
--     EFFECTIVE (authoritative) instant, so overtime (0031), the home screen and
--     every other reader get the corrected time with no further change.
--
-- The 0029 body of record_clock_event() moves, otherwise unchanged, into
-- _record_clock_event_core() so there is exactly one copy of the geofence /
-- lateness logic. The old 5-argument record_clock_event() stays as a thin
-- trusted-time wrapper for SQL tests and admin tooling, but is NO LONGER
-- executable by app users (it would let a client pick its own time again).

-- ---------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------
alter table public.attendance_events
  add column device_reported_at timestamptz,
  add column time_source        text not null default 'device_legacy'
    check (time_source in ('server', 'device_offline', 'device_legacy')),
  add column clock_skew_seconds integer,
  add column time_flagged       boolean not null default false,
  add column time_flag_reason   text
    check (time_flag_reason in ('device_clock_skew', 'offline_queued', 'queued_time_rejected')),
  add column attempt_id         uuid;

update public.attendance_events set device_reported_at = client_captured_at;

create unique index attendance_events_attempt_uidx
  on public.attendance_events (employee_id, attempt_id)
  where attempt_id is not null;

create index attendance_events_flagged_idx
  on public.attendance_events (organization_id, client_captured_at desc)
  where time_flagged;

comment on column public.attendance_events.client_captured_at is
  'The EFFECTIVE instant of the event - what payroll, lateness and overtime use. Since 0032 this is the server receipt time for live taps, or a bounds-checked device time for offline-queued taps (see time_source). The raw phone clock is in device_reported_at. (Name kept for compatibility with 0031 and the app.)';
comment on column public.attendance_events.device_reported_at is
  'What the phone said the time was when the button was tapped. Informational / audit only since 0032; never used for pay.';
comment on column public.attendance_events.time_source is
  'server = taken from the database clock; device_offline = device time accepted for an offline-queued tap; device_legacy = pre-0032 row or the trusted-time wrapper.';
comment on column public.attendance_events.clock_skew_seconds is
  'device_reported_at minus server receipt time, in seconds (positive = phone ahead). NULL for legacy rows.';
comment on column public.attendance_events.time_flagged is
  'True when the time was not simply the server clock at a matching device clock: device clock off by more than 2 minutes, an offline-queued tap, or an offline claim that failed the bounds checks.';
comment on column public.attendance_events.attempt_id is
  'Client-generated id of the tap, so a retry of the same tap is recognised instead of inserted twice.';

-- ---------------------------------------------------------------------
-- 2. Result builder for an already-recorded event (retry / double-tap)
-- ---------------------------------------------------------------------
create or replace function public._clock_event_result(p_event public.attendance_events)
returns jsonb
language plpgsql
stable
set search_path = public
as $$
declare
  v_day public.attendance_days%rowtype;
begin
  if p_event.event_type = 'clock_in' then
    select * into v_day from public.attendance_days
      where employee_id = p_event.employee_id
        and work_date = (p_event.client_captured_at at time zone 'Africa/Nairobi')::date;
  end if;

  return jsonb_build_object(
    'success', true,
    'duplicate', true,
    'event_id', p_event.id,
    'distance_meters', p_event.distance_meters,
    'status', v_day.status,
    'minutes_late', v_day.minutes_late,
    'late_minutes_since_start', v_day.late_minutes_since_start,
    'non_deductible_reason', v_day.non_deductible_reason,
    'recorded_at', p_event.client_captured_at,
    'time_source', p_event.time_source,
    'time_flagged', p_event.time_flagged
  );
end;
$$;

revoke all on function public._clock_event_result(public.attendance_events) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Core: the 0029 record_clock_event() body, driven by an effective time
-- ---------------------------------------------------------------------
create or replace function public._record_clock_event_core(
  p_event_type text,
  p_effective_at timestamptz,
  p_device_reported_at timestamptz,
  p_latitude double precision,
  p_longitude double precision,
  p_accuracy_meters double precision,
  p_time_source text,
  p_skew_seconds integer,
  p_flagged boolean,
  p_flag_reason text,
  p_attempt_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_employee    public.profiles%rowtype;
  v_location    public.work_locations%rowtype;
  v_distance    double precision;
  v_event_id    uuid;
  v_work_date   date;
  v_local_time  time;
  v_status      text;
  v_minutes_late integer;
  v_raw_late_minutes integer;
  v_reason      text;
  v_existing_day public.attendance_days%rowtype;
  v_dup         public.attendance_events%rowtype;
begin
  if p_event_type not in ('clock_in', 'clock_out') then
    return jsonb_build_object('success', false, 'reason', 'invalid_event_type');
  end if;

  select * into v_employee from public.profiles where id = auth.uid();
  if not found or v_employee.status <> 'active' then
    return jsonb_build_object('success', false, 'reason', 'account_inactive');
  end if;

  if v_employee.work_location_id is null then
    return jsonb_build_object('success', false, 'reason', 'no_work_location_assigned');
  end if;

  select * into v_location from public.work_locations
    where id = v_employee.work_location_id and status = 'active';
  if not found then
    return jsonb_build_object('success', false, 'reason', 'work_location_inactive');
  end if;

  v_distance := public.haversine_meters(p_latitude, p_longitude, v_location.latitude, v_location.longitude);

  if v_distance > v_location.radius_meters then
    return jsonb_build_object(
      'success', false,
      'reason', 'outside_geofence',
      'distance_meters', v_distance,
      'radius_meters', v_location.radius_meters
    );
  end if;

  begin
    insert into public.attendance_events (
      organization_id, employee_id, work_location_id, event_type,
      client_captured_at, latitude, longitude, accuracy_meters, distance_meters,
      device_reported_at, time_source, clock_skew_seconds, time_flagged, time_flag_reason, attempt_id
    ) values (
      v_employee.organization_id, v_employee.id, v_location.id, p_event_type,
      p_effective_at, p_latitude, p_longitude, p_accuracy_meters, v_distance,
      p_device_reported_at, p_time_source, p_skew_seconds, p_flagged, p_flag_reason, p_attempt_id
    )
    returning id into v_event_id;
  exception when unique_violation then
    -- Two requests for the same tap raced past the pre-check: the first one won.
    select * into v_dup from public.attendance_events
      where employee_id = v_employee.id and attempt_id = p_attempt_id;
    return public._clock_event_result(v_dup);
  end;

  v_status := null;
  v_minutes_late := null;

  if p_event_type = 'clock_in' then
    -- ASSUMPTION: single fixed timezone (Africa/Nairobi) for the whole platform.
    v_work_date := (p_effective_at at time zone 'Africa/Nairobi')::date;
    v_local_time := (p_effective_at at time zone 'Africa/Nairobi')::time;

    select * into v_existing_day from public.attendance_days
      where employee_id = v_employee.id and work_date = v_work_date;

    if not found then
      v_raw_late_minutes := greatest(
        0,
        ceil(extract(epoch from (v_local_time - v_location.start_time)) / 60)::int
      );

      v_reason := public.non_deductible_day_reason(v_employee.id, v_work_date);

      if v_reason is not null then
        v_status := 'on_time';
        v_minutes_late := 0;
        v_raw_late_minutes := 0;
      elsif v_local_time <= v_location.start_time + make_interval(mins => v_location.grace_period_minutes) then
        v_status := 'on_time';
        v_minutes_late := 0;
      else
        v_status := 'late';
        v_minutes_late := greatest(0, v_raw_late_minutes - v_location.grace_period_minutes);
      end if;

      insert into public.attendance_days (
        organization_id, employee_id, work_date, status,
        first_clock_in_at, minutes_late, work_location_id, late_minutes_since_start,
        non_deductible_reason
      ) values (
        v_employee.organization_id, v_employee.id, v_work_date, v_status,
        p_effective_at, v_minutes_late, v_location.id, v_raw_late_minutes,
        v_reason
      );
    else
      v_status := v_existing_day.status;
      v_minutes_late := v_existing_day.minutes_late;
      v_raw_late_minutes := v_existing_day.late_minutes_since_start;
      v_reason := v_existing_day.non_deductible_reason;
    end if;
  end if;

  return jsonb_build_object(
    'success', true,
    'event_id', v_event_id,
    'distance_meters', v_distance,
    'status', v_status,
    'minutes_late', v_minutes_late,
    'late_minutes_since_start', v_raw_late_minutes,
    'non_deductible_reason', v_reason,
    'recorded_at', p_effective_at,
    'time_source', p_time_source,
    'time_flagged', p_flagged
  );
end;
$$;

-- The core trusts whatever time it is handed, so nobody but its two wrappers
-- (which run as the owner) may call it.
revoke all on function public._record_clock_event_core(text, timestamptz, timestamptz, double precision, double precision, double precision, text, integer, boolean, text, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. Legacy 5-argument function: trusted-time wrapper, not app-callable
-- ---------------------------------------------------------------------
create or replace function public.record_clock_event(
  p_event_type text,
  p_client_captured_at timestamptz,
  p_latitude double precision,
  p_longitude double precision,
  p_accuracy_meters double precision
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  return public._record_clock_event_core(
    p_event_type, p_client_captured_at, p_client_captured_at,
    p_latitude, p_longitude, p_accuracy_meters,
    'device_legacy', null, false, null, null
  );
end;
$$;

comment on function public.record_clock_event(text, timestamptz, double precision, double precision, double precision) is
  'Trusted-time wrapper kept for SQL tests and admin tooling: records the event at EXACTLY the time given. Not executable by app users since 0032 - they must use record_clock_event_v2(), which takes the time from the server clock.';

revoke all on function public.record_clock_event(text, timestamptz, double precision, double precision, double precision) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 5. The app-facing function
-- ---------------------------------------------------------------------
create or replace function public.record_clock_event_v2(
  p_event_type text,
  p_device_captured_at timestamptz,
  p_latitude double precision,
  p_longitude double precision,
  p_accuracy_meters double precision,
  p_attempt_id uuid default null,
  p_queued boolean default false
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  -- Tunables. Kept as constants on purpose: they are part of the pay-accuracy
  -- contract and should change by migration, not by a settings row.
  c_skew_tolerance  constant interval := interval '120 seconds';
  c_max_offline     constant interval := interval '24 hours';
  c_double_tap      constant interval := interval '60 seconds';

  v_uid        uuid := auth.uid();
  v_now        timestamptz := clock_timestamp();
  v_existing   public.attendance_events%rowtype;
  v_last       public.attendance_events%rowtype;
  v_has_last   boolean;
  v_effective  timestamptz;
  v_source     text;
  v_flagged    boolean := false;
  v_flag       text := null;
  v_skew       integer;
begin
  if v_uid is null then
    return jsonb_build_object('success', false, 'reason', 'not_authenticated');
  end if;
  if p_event_type not in ('clock_in', 'clock_out') then
    return jsonb_build_object('success', false, 'reason', 'invalid_event_type');
  end if;

  -- Idempotent retry: this exact tap was already recorded.
  if p_attempt_id is not null then
    select * into v_existing from public.attendance_events
      where employee_id = v_uid and attempt_id = p_attempt_id;
    if found then
      return public._clock_event_result(v_existing);
    end if;
  end if;

  v_skew := case when p_device_captured_at is null then null
                 else round(extract(epoch from (p_device_captured_at - v_now)))::integer end;

  select * into v_last from public.attendance_events
    where employee_id = v_uid
    order by client_captured_at desc, created_at desc
    limit 1;
  v_has_last := found;

  if not coalesce(p_queued, false) then
    -- Live tap: the database clock decides. The phone's clock is only
    -- recorded, and flagged when it is visibly wrong.
    v_effective := v_now;
    v_source := 'server';
    if v_skew is not null and abs(v_skew) > extract(epoch from c_skew_tolerance) then
      v_flagged := true;
      v_flag := 'device_clock_skew';
    end if;
  elsif p_device_captured_at is null
     or p_device_captured_at > v_now + c_skew_tolerance
     or p_device_captured_at < v_now - c_max_offline
     or (v_has_last and p_device_captured_at <= v_last.client_captured_at) then
    -- Claims to be an offline tap but the claimed time is impossible (future,
    -- too old, or before the employee's own latest event). Keep the event, at
    -- the time we actually received it.
    v_effective := v_now;
    v_source := 'server';
    v_flagged := true;
    v_flag := 'queued_time_rejected';
  else
    -- Genuine-looking offline tap: honour the device time (never later than receipt).
    v_effective := least(p_device_captured_at, v_now);
    v_source := 'device_offline';
    v_flagged := true;
    v_flag := 'offline_queued';
  end if;

  -- Accidental double-tap: same event type again within 60s of the last one.
  if v_has_last
     and v_last.event_type = p_event_type
     and v_effective >= v_last.client_captured_at
     and v_effective - v_last.client_captured_at < c_double_tap then
    return public._clock_event_result(v_last);
  end if;

  return public._record_clock_event_core(
    p_event_type, v_effective, p_device_captured_at,
    p_latitude, p_longitude, p_accuracy_meters,
    v_source, v_skew, v_flagged, v_flag, p_attempt_id
  );
end;
$$;

comment on function public.record_clock_event_v2(text, timestamptz, double precision, double precision, double precision, uuid, boolean) is
  'The only way an Employee''s own client writes to attendance_events/attendance_days. The recorded time comes from the database clock; the device time is stored for audit and honoured only for bounds-checked offline-queued taps. Acts only as auth.uid().';

revoke all on function public.record_clock_event_v2(text, timestamptz, double precision, double precision, double precision, uuid, boolean) from public, anon;
grant execute on function public.record_clock_event_v2(text, timestamptz, double precision, double precision, double precision, uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------
-- 6. Server time for the clock widget (no table access, authenticated only)
-- ---------------------------------------------------------------------
create or replace function public.server_time()
returns timestamptz
language sql
as $$ select clock_timestamp() $$;

revoke all on function public.server_time() from public, anon;
grant execute on function public.server_time() to authenticated;
