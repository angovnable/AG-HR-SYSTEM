-- 0004_payroll.sql
-- Phase 3 — Deduction & Payroll Engine (FR-PAY-01 to FR-PAY-08)
--
-- Two things happen server-side and only server-side, per FR-PAY-07:
--   1. run_day_close() finalizes real "absent" attendance_days rows for
--      any working day with no clock-in (the piece Phase 2 deliberately
--      deferred here), for exactly the reason documented in Phase 2's
--      migration: it needs to happen in the same pass as...
--   2. ...computing that day's deduction (late or absent) into the new
--      deductions ledger, using organization_settings for the
--      admin-configurable rate/working-days-per-month.
-- Both run inside one SECURITY DEFINER function, invoked by a scheduled
-- job (see supabase/cron-setup.sql — deliberately NOT run from inside
-- this migration; see that file for why) or manually by an Admin via
-- runDayCloseNow() for backfill/testing.

-- ---------------------------------------------------------------------
-- organization_settings — the Admin-configurable payroll knobs
-- FR-PAY-02 requires ("the per-hour rate and grace period shall be
-- configurable"). Grace period is already per-work-location (Phase 2);
-- these three are org-wide monetary/calendar policy, so they live here
-- instead.
-- ---------------------------------------------------------------------
create table public.organization_settings (
  organization_id                   uuid primary key references public.organizations (id),
  late_deduction_rate_kes_per_hour  numeric(10, 2) not null default 50,
  working_days_per_month            integer not null default 26,
  -- Postgres extract(dow from date) convention: 0=Sunday..6=Saturday.
  -- Default is a 6-day Mon-Sat work week — a reasonable Kenyan-context
  -- default, but this is an ASSUMPTION, not a confirmed decision from
  -- the SRS (which specifies the deduction formulas but not a default
  -- work week). Admin-adjustable on /admin/settings.
  working_days_of_week              smallint[] not null default '{1,2,3,4,5,6}',
  created_at                        timestamptz not null default now(),
  updated_at                        timestamptz not null default now()
);

comment on table public.organization_settings is
  'One row per organization, auto-created by handle_new_organization() whenever an organization is inserted. working_days_per_month feeds FR-PAY-04''s absence formula (daily rate = base_salary / working_days_per_month); late_deduction_rate_kes_per_hour feeds FR-PAY-02.';

create trigger organization_settings_set_updated_at
  before update on public.organization_settings
  for each row execute function public.set_updated_at();

alter table public.organization_settings enable row level security;

create policy "organization_settings_select"
  on public.organization_settings
  for select
  to authenticated
  using (public.is_super_admin() or organization_id = public.current_org_id());

create policy "organization_settings_update"
  on public.organization_settings
  for update
  to authenticated
  using (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()))
  with check (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));

-- No insert/delete policy for clients — rows are created only by the
-- trigger below (or the backfill just under it for pre-existing orgs).

create or replace function public.handle_new_organization()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.organization_settings (organization_id) values (new.id);
  return new;
end;
$$;

create trigger organizations_create_settings
  after insert on public.organizations
  for each row execute function public.handle_new_organization();

-- Backfill: any organization created before this migration (e.g. the
-- "AG Tech Hub" org from scripts/bootstrap-super-admin.ts, or any real
-- client organization already onboarded in Phases 1-2) needs a row too.
insert into public.organization_settings (organization_id)
select id from public.organizations
on conflict (organization_id) do nothing;

-- ---------------------------------------------------------------------
-- profiles.base_salary — FR-PAY-01
-- ---------------------------------------------------------------------
alter table public.profiles
  add column base_salary numeric(12, 2);

comment on column public.profiles.base_salary is
  'Monthly base salary (FR-PAY-01). ASSUMPTION: monthly only — FR-PAY-01''s "or other period" flexibility is not implemented; every deduction/payroll calculation in this migration assumes a calendar month. Revisit if the client needs weekly/bi-weekly payroll.';

-- ---------------------------------------------------------------------
-- attendance_days gets two more columns so run_day_close() (and the
-- payslip breakdown, FR-PAY-05) don't need to re-derive them later:
--   work_location_id  — which location's start_time/rate applied, a
--                        historical snapshot independent of whatever the
--                        employee is assigned to today.
--   late_minutes_since_start — raw minutes between the official start
--                        time and the actual clock-in, with NO grace
--                        period subtracted. This is deliberately
--                        different from minutes_late (added in Phase 2),
--                        which IS grace-adjusted for on-screen display.
--                        FR-PAY-02's worked examples (65 min after start
--                        = 1 full hour late = KES 50) only match when
--                        hours-late is floor(RAW elapsed minutes / 60) —
--                        see record_clock_event() below.
-- ---------------------------------------------------------------------
alter table public.attendance_days
  add column work_location_id uuid references public.work_locations (id),
  add column late_minutes_since_start integer;

comment on column public.attendance_days.late_minutes_since_start is
  'Raw minutes from work_locations.start_time to the actual clock-in, NOT grace-adjusted. Deliberately separate from minutes_late (grace-adjusted, for attendance display) because FR-PAY-02''s deduction formula floors THIS raw value, not the grace-adjusted one — see the worked examples in the FR-PAY-02 requirement text.';

-- ---------------------------------------------------------------------
-- record_clock_event() — redefined (same signature) to also populate
-- work_location_id and late_minutes_since_start on the attendance_days
-- row it creates. Everything else about this function is unchanged from
-- 0003_attendance.sql.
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
    v_work_date := (p_client_captured_at at time zone 'Africa/Nairobi')::date;
    v_local_time := (p_client_captured_at at time zone 'Africa/Nairobi')::time;

    select * into v_existing_day from public.attendance_days
      where employee_id = v_employee.id and work_date = v_work_date;

    if not found then
      v_raw_late_minutes := greatest(
        0,
        ceil(extract(epoch from (v_local_time - v_location.start_time)) / 60)::int
      );

      if v_local_time <= v_location.start_time + make_interval(mins => v_location.grace_period_minutes) then
        v_status := 'on_time';
        v_minutes_late := 0;
      else
        v_status := 'late';
        v_minutes_late := greatest(0, v_raw_late_minutes - v_location.grace_period_minutes);
      end if;

      insert into public.attendance_days (
        organization_id, employee_id, work_date, status,
        first_clock_in_at, minutes_late, work_location_id, late_minutes_since_start
      ) values (
        v_employee.organization_id, v_employee.id, v_work_date, v_status,
        p_client_captured_at, v_minutes_late, v_location.id, v_raw_late_minutes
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

-- ---------------------------------------------------------------------
-- deductions — the per-day ledger FR-PAY-05/06/08 all read and write.
-- One row per (employee, work_date, deduction_type) for the two
-- automatic types; unlimited manual rows on top (an Admin might add more
-- than one manual adjustment for the same day).
-- ---------------------------------------------------------------------
create table public.deductions (
  id                    uuid primary key default gen_random_uuid(),
  organization_id       uuid not null references public.organizations (id),
  employee_id           uuid not null references public.profiles (id),
  work_date             date not null,
  deduction_type        text not null check (deduction_type in ('late', 'absent', 'manual')),
  amount                numeric(12, 2) not null,
  hours_late            integer,
  attendance_day_id     uuid references public.attendance_days (id),
  is_manual_adjustment  boolean not null default false,
  adjustment_reason     text,
  adjusted_by           uuid references public.profiles (id),
  is_reversed           boolean not null default false,
  reversed_reason       text,
  reversed_by           uuid references public.profiles (id),
  reversed_at           timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

comment on table public.deductions is
  'FR-PAY-05''s breakdown, FR-PAY-06''s payroll summary, and FR-PAY-08''s override target are all this table. "late" and "absent" rows (amount may legitimately be 0 for "late" — see FR-PAY-02''s worked examples) are inserted by run_day_close(); "manual" rows and reversals are Admin actions logged here directly since Admin writes are already trusted (same pattern as the Phase 2 attendance override).';

-- Only "late"/"absent" rows are constrained to one-per-employee-per-day —
-- an employee is never both late and absent the same day, so a single
-- day-close pass can never legitimately produce two. Manual rows are
-- unrestricted.
create unique index deductions_unique_auto
  on public.deductions (employee_id, work_date, deduction_type)
  where deduction_type in ('late', 'absent');

create trigger deductions_set_updated_at
  before update on public.deductions
  for each row execute function public.set_updated_at();

alter table public.deductions enable row level security;

create policy "deductions_select"
  on public.deductions
  for select
  to authenticated
  using (
    public.is_super_admin()
    or (organization_id = public.current_org_id() and (employee_id = auth.uid() or public.is_org_staff()))
  );
  -- FR-PAY-05: the employee can see their own deduction breakdown.

create policy "deductions_insert"
  on public.deductions
  for insert
  to authenticated
  with check (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));
  -- run_day_close()'s automatic inserts bypass this via SECURITY DEFINER
  -- (same reasoning as attendance_events/attendance_days in Phase 2);
  -- this policy is what lets an Admin's manual-deduction action insert
  -- directly.

create policy "deductions_update"
  on public.deductions
  for update
  to authenticated
  using (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()))
  with check (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));
  -- FR-PAY-08: reversing a deduction is an update (is_reversed = true),
  -- not a delete — the original figure must stay visible/auditable.

-- No delete policy anywhere on deductions — a wrong deduction is
-- reversed, never removed, so the audit trail (and the employee-visible
-- breakdown) always shows what actually happened.

-- ---------------------------------------------------------------------
-- run_day_close() — FR-PAY-03/04/07. SECURITY DEFINER so it can write
-- attendance_days/deductions across every organization in one call
-- (bypassing the org-scoped RLS above entirely, deliberately — this is
-- the platform-level batch job, not a per-org action).
-- ---------------------------------------------------------------------
create or replace function public.run_day_close(p_work_date date default (current_date - 1))
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_employee      record;
  v_settings      record;
  v_day           record;
  v_daily_rate    numeric;
  v_hours_late    integer;
  v_amount        numeric;
  v_processed     integer := 0;
  v_absent_marked integer := 0;
  v_deductions    integer := 0;
begin
  for v_employee in
    select p.*
    from public.profiles p
    where p.role = 'employee' and p.status = 'active' and p.work_location_id is not null
  loop
    select * into v_settings from public.organization_settings
      where organization_id = v_employee.organization_id;
    if not found then
      continue; -- shouldn't happen (every org gets a row via the trigger/backfill above), but skip defensively
    end if;

    if not (extract(dow from p_work_date)::int = any(v_settings.working_days_of_week)) then
      continue; -- not a working day per this organization's configured work week
    end if;

    select * into v_day from public.attendance_days
      where employee_id = v_employee.id and work_date = p_work_date;

    if not found then
      -- FR-ATT-06's deferred half: no clock-in recorded on a working day
      -- for an employee with a location assigned => Absent.
      insert into public.attendance_days (
        organization_id, employee_id, work_date, status, work_location_id
      ) values (
        v_employee.organization_id, v_employee.id, p_work_date, 'absent', v_employee.work_location_id
      )
      returning * into v_day;
      v_absent_marked := v_absent_marked + 1;
    end if;

    v_processed := v_processed + 1;

    if v_employee.base_salary is null then
      continue; -- attendance is finalized either way; just can't cost it without a salary on file
    end if;

    if v_day.status = 'absent' then
      if coalesce(v_settings.working_days_per_month, 0) = 0 then
        continue; -- misconfigured — divide-by-zero guard, skip rather than error the whole batch
      end if;
      v_daily_rate := round(v_employee.base_salary / v_settings.working_days_per_month, 2);
      insert into public.deductions (
        organization_id, employee_id, work_date, deduction_type, amount, attendance_day_id
      ) values (
        v_employee.organization_id, v_employee.id, p_work_date, 'absent', v_daily_rate, v_day.id
      )
      on conflict (employee_id, work_date, deduction_type) where deduction_type in ('late', 'absent') do nothing;
      v_deductions := v_deductions + 1;

    elsif v_day.status = 'late' then
      -- FR-PAY-02: floor(RAW minutes since official start / 60) full
      -- hours * rate — see late_minutes_since_start's comment above for
      -- why this uses the raw figure, not the grace-adjusted one.
      v_hours_late := floor(coalesce(v_day.late_minutes_since_start, 0) / 60.0);
      v_amount := v_hours_late * v_settings.late_deduction_rate_kes_per_hour;
      insert into public.deductions (
        organization_id, employee_id, work_date, deduction_type, amount, hours_late, attendance_day_id
      ) values (
        v_employee.organization_id, v_employee.id, p_work_date, 'late', v_amount, v_hours_late, v_day.id
      )
      on conflict (employee_id, work_date, deduction_type) where deduction_type in ('late', 'absent') do nothing;
      v_deductions := v_deductions + 1;
    end if;
  end loop;

  return jsonb_build_object(
    'work_date', p_work_date,
    'employees_processed', v_processed,
    'absent_marked', v_absent_marked,
    'deductions_recorded', v_deductions
  );
end;
$$;

comment on function public.run_day_close(date) is
  'The FR-PAY-03 "automatically at end of each working day" job. Idempotent by design (ON CONFLICT ... DO NOTHING on the auto-deduction unique index, and it never re-marks an existing attendance_days row) — safe to re-run for the same date, e.g. after fixing a misconfigured organization_settings row. See supabase/cron-setup.sql for how to schedule it; runDayCloseNow() in the app also calls this directly for manual/backfill runs.';

revoke all on function public.run_day_close(date) from public;
revoke all on function public.run_day_close(date) from authenticated;
grant execute on function public.run_day_close(date) to service_role;
-- Deliberately service_role-only, NOT authenticated: this function has no
-- per-organization filter at all (it processes every organization in one
-- call), so granting it to `authenticated` would let ANY logged-in user —
-- including a plain Employee — trigger a platform-wide payroll run. The
-- app's manual "run day-close now" action (runDayCloseNow() in
-- lib/payroll/actions.ts) enforces super_admin-only at the Next.js layer
-- and then calls this using the service-role client — the same client
-- already used for account creation in lib/supabase/admin.ts. Scheduled
-- runs (see supabase/cron-setup.sql) use pg_cron, which also executes as
-- a privileged role, not as any particular user's session.
