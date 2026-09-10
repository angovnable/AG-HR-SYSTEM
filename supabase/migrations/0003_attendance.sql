-- 0003_attendance.sql
-- Phase 2 — Attendance & GPS-Based Clock-In (FR-ATT-01 to FR-ATT-10)
--
-- Key design decision: an Employee's own client can never write directly
-- to attendance_events or attendance_days (RLS insert on both is
-- admin-tier only). Self-service clock-in/out instead goes through the
-- record_clock_event() RPC below, a SECURITY DEFINER function that
-- re-derives distance-from-geofence and on-time/late classification
-- itself from the employee's assigned work_location row — never from
-- anything the client asserts. This is the same "never trust the client
-- for figures that feed salary" principle in SRS 5.2, applied one layer
-- upstream of the deduction engine that reads attendance_days in Phase 3.

-- ---------------------------------------------------------------------
-- work_locations
-- Modeled as a table from day one per the Development Guide's
-- design-for-the-future note, even though Phase 1 may only have one or
-- two sites — multi-site is then "add a row," not a schema change.
-- ---------------------------------------------------------------------
create table public.work_locations (
  id                    uuid primary key default gen_random_uuid(),
  organization_id       uuid not null references public.organizations (id),
  name                  text not null,
  latitude              double precision not null,
  longitude             double precision not null,
  radius_meters         integer not null default 100,
  start_time            time not null default '08:00',
  grace_period_minutes  integer not null default 10,
  status                text not null default 'active' check (status in ('active', 'inactive')),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

create trigger work_locations_set_updated_at
  before update on public.work_locations
  for each row execute function public.set_updated_at();

alter table public.work_locations enable row level security;

create policy "work_locations_select"
  on public.work_locations
  for select
  to authenticated
  using (public.is_super_admin() or organization_id = public.current_org_id());
  -- Employees can read their org's locations (needed to show "you're
  -- assigned to <name>" on /me before they've clocked in), not just Admins.

create policy "work_locations_insert"
  on public.work_locations
  for insert
  to authenticated
  with check (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));

create policy "work_locations_update"
  on public.work_locations
  for update
  to authenticated
  using (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()))
  with check (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));

-- An employee's assigned work location. Nullable: a brand-new employee
-- has none until an Admin assigns one (createEmployee / the employees
-- list, both updated this phase).
alter table public.profiles
  add column work_location_id uuid references public.work_locations (id);

-- ---------------------------------------------------------------------
-- attendance_events — immutable raw log. One row per clock-in/out tap.
-- No update policy at all: corrections happen by admin override on
-- attendance_days (below) plus an audit_log entry, never by editing a
-- past event.
-- ---------------------------------------------------------------------
create table public.attendance_events (
  id                  uuid primary key default gen_random_uuid(),
  organization_id     uuid not null references public.organizations (id),
  employee_id         uuid not null references public.profiles (id),
  work_location_id    uuid not null references public.work_locations (id),
  event_type          text not null check (event_type in ('clock_in', 'clock_out')),
  -- The moment the employee tapped the button, captured on-device. Distinct
  -- from created_at (when the row actually reached the server) because
  -- FR-ATT-08 requires the original attempt moment to survive an offline
  -- queue-and-sync — those two can differ by minutes.
  client_captured_at  timestamptz not null,
  latitude            double precision not null,
  longitude           double precision not null,
  accuracy_meters     double precision,
  distance_meters     double precision not null,
  created_at          timestamptz not null default now()
);

comment on column public.attendance_events.distance_meters is
  'Distance from work_locations.{latitude,longitude} at the moment of this event, computed server-side inside record_clock_event(). Every row in this table already passed the geofence check by construction — a rejected attempt (FR-ATT-03) is never inserted.';

alter table public.attendance_events enable row level security;

create policy "attendance_events_select"
  on public.attendance_events
  for select
  to authenticated
  using (
    public.is_super_admin()
    or (organization_id = public.current_org_id() and (employee_id = auth.uid() or public.is_org_staff()))
  );

create policy "attendance_events_insert"
  on public.attendance_events
  for insert
  to authenticated
  with check (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));
  -- Deliberately NOT employee_id = auth.uid() — an employee's own
  -- clock-in never inserts here directly, only through
  -- record_clock_event()'s SECURITY DEFINER bypass. This policy exists
  -- for a future admin-side "log a manual attendance event" tool, not
  -- for employee self-service.

-- No update/delete policy — immutable once inserted, by default-deny.

-- ---------------------------------------------------------------------
-- attendance_days — one row per employee per calendar day: the
-- classified status (FR-ATT-06) that Phase 3's deduction engine and the
-- Admin dashboard/Employee history both read. Written by
-- record_clock_event() for the normal case, or directly by an Org
-- Admin/HR Admin for a manual override (FR-ATT-07).
-- ---------------------------------------------------------------------
create table public.attendance_days (
  id                  uuid primary key default gen_random_uuid(),
  organization_id     uuid not null references public.organizations (id),
  employee_id         uuid not null references public.profiles (id),
  work_date           date not null,
  status              text not null check (status in ('on_time', 'late', 'absent')),
  first_clock_in_at   timestamptz,
  minutes_late        integer not null default 0,
  is_manual_override  boolean not null default false,
  override_reason     text,
  override_by         uuid references public.profiles (id),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),

  unique (employee_id, work_date)
);

comment on table public.attendance_days is
  'The authoritative daily status Phase 3''s deduction engine reads. Absence is NOT auto-populated here yet in Phase 2 — a day with no clock-in simply has no row. The day-close batch job that inserts a real "absent" row (or confirms an approved-leave exemption, once Phase 4 exists) belongs to Phase 3, per the Development Guide, since that is also when it needs to trigger the deduction calculation in the same pass. Until then, "no row for a past work day" is treated as absent at query time by the dashboard/history views, not persisted.';

create trigger attendance_days_set_updated_at
  before update on public.attendance_days
  for each row execute function public.set_updated_at();

alter table public.attendance_days enable row level security;

create policy "attendance_days_select"
  on public.attendance_days
  for select
  to authenticated
  using (
    public.is_super_admin()
    or (organization_id = public.current_org_id() and (employee_id = auth.uid() or public.is_org_staff()))
  );

create policy "attendance_days_insert"
  on public.attendance_days
  for insert
  to authenticated
  with check (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));
  -- Same reasoning as attendance_events_insert: employee-triggered rows
  -- are written by record_clock_event()'s security-definer bypass, not
  -- this policy. This policy is what lets an Admin's manual override
  -- create a day that has no clock-in at all (e.g. confirmed on-site
  -- attendance despite a GPS/device failure).

create policy "attendance_days_update"
  on public.attendance_days
  for update
  to authenticated
  using (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()))
  with check (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));
  -- FR-ATT-07: this is the "manually override an attendance record" path.

-- ---------------------------------------------------------------------
-- audit_log — generic append-only trail. FR-ATT-07 requires the override
-- reason and admin identity to be logged now, not deferred to Phase 6
-- (Phase 6 only adds the *viewer* UI on top of this table).
-- ---------------------------------------------------------------------
create table public.audit_log (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references public.organizations (id),
  actor_id          uuid not null references public.profiles (id),
  action            text not null,
  target_table      text not null,
  target_id         uuid not null,
  reason            text,
  metadata          jsonb,
  created_at        timestamptz not null default now()
);

comment on table public.audit_log is
  'Generic append-only admin-action trail. action is a short machine tag (e.g. "attendance_override"); metadata carries whatever before/after detail that action needs. No update/delete policy — audit entries are never edited or removed.';

alter table public.audit_log enable row level security;

create policy "audit_log_select"
  on public.audit_log
  for select
  to authenticated
  using (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));

create policy "audit_log_insert"
  on public.audit_log
  for insert
  to authenticated
  with check (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));

-- No update/delete policy anywhere on audit_log — immutable by construction.

-- ---------------------------------------------------------------------
-- Geo + classification — the two pieces of logic that must never be
-- trusted from the client. A TypeScript mirror of the classification
-- half lives at src/lib/attendance/classify.ts for client-side preview
-- and unit tests; THIS is the version that actually decides what gets
-- stored. Keep both in sync by hand — there is no shared-source-of-truth
-- mechanism between SQL and TypeScript here, which is a known drift risk
-- worth revisiting later (e.g. a Postgres-callable Edge Function shared
-- with the frontend) if the classification rules grow more complex than
-- "grace period past start time."
-- ---------------------------------------------------------------------
create or replace function public.haversine_meters(
  lat1 double precision, lon1 double precision,
  lat2 double precision, lon2 double precision
) returns double precision
language sql
immutable
as $$
  select 2 * 6371000 * asin(
    sqrt(
      power(sin(radians(lat2 - lat1) / 2), 2) +
      cos(radians(lat1)) * cos(radians(lat2)) *
      power(sin(radians(lon2 - lon1) / 2), 2)
    )
  );
$$;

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
declare
  v_employee    public.profiles%rowtype;
  v_location    public.work_locations%rowtype;
  v_distance    double precision;
  v_event_id    uuid;
  v_work_date   date;
  v_local_time  time;
  v_status      text;
  v_minutes_late integer;
  v_existing_day public.attendance_days%rowtype;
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
    -- FR-ATT-03: outside the geofence, so no successful clock-in is
    -- recorded. Distance/radius are returned so the UI can show a
    -- specific, actionable message ("You're 340m away, need to be
    -- within 100m") rather than a generic failure.
    return jsonb_build_object(
      'success', false,
      'reason', 'outside_geofence',
      'distance_meters', v_distance,
      'radius_meters', v_location.radius_meters
    );
  end if;

  insert into public.attendance_events (
    organization_id, employee_id, work_location_id, event_type,
    client_captured_at, latitude, longitude, accuracy_meters, distance_meters
  ) values (
    v_employee.organization_id, v_employee.id, v_location.id, p_event_type,
    p_client_captured_at, p_latitude, p_longitude, p_accuracy_meters, v_distance
  )
  returning id into v_event_id;

  v_status := null;
  v_minutes_late := null;

  if p_event_type = 'clock_in' then
    -- ASSUMPTION: single fixed timezone (Africa/Nairobi) for the whole
    -- platform, matching the client's location. Revisit if a future
    -- organization operates outside Kenya.
    v_work_date := (p_client_captured_at at time zone 'Africa/Nairobi')::date;
    v_local_time := (p_client_captured_at at time zone 'Africa/Nairobi')::time;

    select * into v_existing_day from public.attendance_days
      where employee_id = v_employee.id and work_date = v_work_date;

    if not found then
      -- FR-ATT-06: status is set by the day's FIRST clock-in only —
      -- clocking back in after lunch never changes an already-decided
      -- on_time/late status for the day.
      if v_local_time <= v_location.start_time + make_interval(mins => v_location.grace_period_minutes) then
        v_status := 'on_time';
        v_minutes_late := 0;
      else
        v_status := 'late';
        v_minutes_late := greatest(
          0,
          ceil(extract(epoch from (v_local_time - v_location.start_time)) / 60)::int - v_location.grace_period_minutes
        );
      end if;

      insert into public.attendance_days (
        organization_id, employee_id, work_date, status,
        first_clock_in_at, minutes_late
      ) values (
        v_employee.organization_id, v_employee.id, v_work_date, v_status,
        p_client_captured_at, v_minutes_late
      );
    else
      v_status := v_existing_day.status;
      v_minutes_late := v_existing_day.minutes_late;
    end if;
  end if;

  return jsonb_build_object(
    'success', true,
    'event_id', v_event_id,
    'distance_meters', v_distance,
    'status', v_status,
    'minutes_late', v_minutes_late
  );
end;
$$;

comment on function public.record_clock_event(text, timestamptz, double precision, double precision, double precision) is
  'The only way an Employee''s own client ever writes to attendance_events/attendance_days. SECURITY DEFINER so it can write despite the employee-restrictive RLS insert policies above, but it only ever acts as auth.uid() themselves — there is no employee_id parameter, so one employee can never clock in on another''s behalf even by calling this directly.';

revoke all on function public.record_clock_event(text, timestamptz, double precision, double precision, double precision) from public;
grant execute on function public.record_clock_event(text, timestamptz, double precision, double precision, double precision) to authenticated;
