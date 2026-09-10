-- 0005_leave.sql
-- Phase 4 — Leave Management (FR-LV-01 to FR-LV-05)
--
-- The one requirement that reaches back into earlier phases is FR-LV-05
-- ("approved leave days shall automatically be excluded from
-- lateness/absence calculations") — handled in TWO places, covering both
-- orderings of "request submitted" vs "day already closed":
--   1. run_day_close() (redefined below) checks for approved leave BEFORE
--      marking a day absent/deducting — covers leave approved in advance.
--   2. approveLeaveRequest() (Next.js server action) retroactively marks
--      any already-closed days in the approved range as 'on_leave' and
--      reverses any deduction already applied — covers the more common
--      real-world case of leave (especially sick leave) requested and
--      approved AFTER the day in question already ran through day-close.

-- ---------------------------------------------------------------------
-- leave_types — organization-scoped, so each org can define its own
-- policy. ASSUMPTION: the SRS specifies the leave *workflow* (FR-LV-01
-- to 05) but not which leave types exist or their entitlements — there
-- is no confirmed-decision entry for this. Seeded with reasonable
-- Kenyan-context defaults (Annual 21 days, Sick 14, Compassionate 3,
-- roughly aligned with the Employment Act's minimums) that an Admin
-- should review and adjust on /admin/settings, not treat as final.
-- ---------------------------------------------------------------------
create table public.leave_types (
  id                        uuid primary key default gen_random_uuid(),
  organization_id           uuid not null references public.organizations (id),
  name                      text not null,
  annual_entitlement_days   numeric(5, 1) not null default 0,
  status                    text not null default 'active' check (status in ('active', 'inactive')),
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),

  unique (organization_id, name)
);

comment on table public.leave_types is
  'ASSUMPTION, not a confirmed SRS decision: default types/entitlements are seeded by seed_default_leave_types() below and are a starting point for the Admin to edit on /admin/settings, not a spec requirement.';

create trigger leave_types_set_updated_at
  before update on public.leave_types
  for each row execute function public.set_updated_at();

alter table public.leave_types enable row level security;

create policy "leave_types_select"
  on public.leave_types
  for select
  to authenticated
  using (public.is_super_admin() or organization_id = public.current_org_id());
  -- Every org member can see the types (needed to fill out a leave
  -- request and view balances), not just Admins.

create policy "leave_types_insert"
  on public.leave_types
  for insert
  to authenticated
  with check (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));

create policy "leave_types_update"
  on public.leave_types
  for update
  to authenticated
  using (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()))
  with check (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));

create or replace function public.seed_default_leave_types()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.leave_types (organization_id, name, annual_entitlement_days) values
    (new.id, 'Annual', 21),
    (new.id, 'Sick', 14),
    (new.id, 'Compassionate', 3);
  return new;
end;
$$;

create trigger organizations_seed_leave_types
  after insert on public.organizations
  for each row execute function public.seed_default_leave_types();

-- Backfill for organizations created before this migration (e.g. the
-- bootstrap "AG Tech Hub" org, or any real client org already onboarded).
insert into public.leave_types (organization_id, name, annual_entitlement_days)
select o.id, t.name, t.days
from public.organizations o
cross join (values ('Annual', 21), ('Sick', 14), ('Compassionate', 3)) as t(name, days)
where not exists (
  select 1 from public.leave_types lt where lt.organization_id = o.id
);

-- ---------------------------------------------------------------------
-- leave_requests
-- ---------------------------------------------------------------------
create table public.leave_requests (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id),
  employee_id      uuid not null references public.profiles (id),
  leave_type_id    uuid not null references public.leave_types (id),
  start_date       date not null,
  end_date         date not null,
  reason           text not null,
  status           text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  admin_comment    text,
  reviewed_by      uuid references public.profiles (id),
  reviewed_at      timestamptz,
  -- Server-computed (see leave_requests_compute_days below), never
  -- client-supplied: counts only the organization's configured working
  -- days within [start_date, end_date], since that's what actually
  -- matters for FR-LV-05's exclusion and for a meaningful balance. Not a
  -- security-sensitive figure either way (see the migration header
  -- comment — the actual payroll exemption checks status + date range
  -- directly, never this count) but computed server-side anyway as good
  -- practice.
  days_requested   numeric(5, 1),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  constraint leave_requests_valid_range check (end_date >= start_date)
);

create trigger leave_requests_set_updated_at
  before update on public.leave_requests
  for each row execute function public.set_updated_at();

alter table public.leave_requests enable row level security;

create policy "leave_requests_select"
  on public.leave_requests
  for select
  to authenticated
  using (
    public.is_super_admin()
    or (organization_id = public.current_org_id() and (employee_id = auth.uid() or public.is_org_staff()))
  );

create policy "leave_requests_insert"
  on public.leave_requests
  for insert
  to authenticated
  with check (
    public.is_super_admin()
    or (organization_id = public.current_org_id() and (employee_id = auth.uid() or public.is_org_staff()))
  );
  -- Employees submit their own (FR-LV-01); an Admin logging one on an
  -- employee's behalf is also allowed since is_org_staff() covers it —
  -- there's no separate "logged by admin" flag, which is a minor gap if
  -- that distinction ever matters for reporting.

create policy "leave_requests_update"
  on public.leave_requests
  for update
  to authenticated
  using (
    public.is_super_admin()
    or (organization_id = public.current_org_id() and (employee_id = auth.uid() or public.is_org_staff()))
  )
  with check (
    public.is_super_admin()
    or (organization_id = public.current_org_id() and (employee_id = auth.uid() or public.is_org_staff()))
  );
  -- Broad at the RLS layer on purpose — the trigger below is what
  -- actually stops an employee from approving their own request; RLS
  -- only decides who may attempt an update at all, same division of
  -- labor as profiles_guard_self_update() in Phase 1.

-- No delete policy — cancellation is a status change (FR-LV-04), never a
-- row removal, so the request stays visible in history either way.

create or replace function public.leave_requests_guard_employee_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() = old.employee_id and not (public.is_super_admin() or public.is_org_staff()) then
    -- FR-LV-04: an employee acting on their own request may ONLY cancel
    -- a still-pending one. Approving/rejecting (with the reviewer
    -- identity + comment that implies) is admin-tier only, enforced here
    -- rather than left to the client to simply not offer the button.
    if old.status <> 'pending' or new.status <> 'cancelled' then
      raise exception 'You can only cancel a leave request that is still pending.';
    end if;
    new.leave_type_id := old.leave_type_id;
    new.start_date := old.start_date;
    new.end_date := old.end_date;
    new.reason := old.reason;
    new.admin_comment := old.admin_comment;
    new.reviewed_by := old.reviewed_by;
    new.reviewed_at := old.reviewed_at;
    new.days_requested := old.days_requested;
    new.organization_id := old.organization_id;
    new.employee_id := old.employee_id;
  end if;
  return new;
end;
$$;

create trigger leave_requests_guard_employee_update
  before update on public.leave_requests
  for each row execute function public.leave_requests_guard_employee_update();

create or replace function public.leave_requests_compute_days()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_working_days smallint[];
  v_count integer := 0;
  v_day date;
begin
  select working_days_of_week into v_working_days
    from public.organization_settings where organization_id = new.organization_id;

  if v_working_days is null then
    v_working_days := '{1,2,3,4,5,6}'; -- organization_settings should always exist; defensive fallback only
  end if;

  v_day := new.start_date;
  while v_day <= new.end_date loop
    if extract(dow from v_day)::int = any(v_working_days) then
      v_count := v_count + 1;
    end if;
    v_day := v_day + 1;
  end loop;

  new.days_requested := v_count;
  return new;
end;
$$;

create trigger leave_requests_compute_days
  before insert on public.leave_requests
  for each row execute function public.leave_requests_compute_days();

-- ---------------------------------------------------------------------
-- attendance_days gains a 4th status: 'on_leave' (FR-LV-05). Distinct
-- from 'absent' so the Admin dashboard and Employee history can show
-- "on approved leave" rather than implying an unexplained absence.
-- ---------------------------------------------------------------------
alter table public.attendance_days drop constraint attendance_days_status_check;
alter table public.attendance_days add constraint attendance_days_status_check
  check (status in ('on_time', 'late', 'absent', 'on_leave'));

-- ---------------------------------------------------------------------
-- run_day_close() — redefined (same signature) to check for approved
-- leave before marking a day absent or computing a deduction. Everything
-- else is unchanged from 0004_payroll.sql.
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
  v_on_leave      boolean;
  v_daily_rate    numeric;
  v_hours_late    integer;
  v_amount        numeric;
  v_processed     integer := 0;
  v_absent_marked integer := 0;
  v_on_leave_marked integer := 0;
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
      continue;
    end if;

    if not (extract(dow from p_work_date)::int = any(v_settings.working_days_of_week)) then
      continue;
    end if;

    select * into v_day from public.attendance_days
      where employee_id = v_employee.id and work_date = p_work_date;

    if not found then
      -- FR-LV-05: an approved leave request covering this date means no
      -- clock-in was ever expected — mark on_leave, not absent, and skip
      -- the deduction entirely (no deductions row at all for on_leave).
      select exists (
        select 1 from public.leave_requests lr
        where lr.employee_id = v_employee.id
          and lr.status = 'approved'
          and p_work_date between lr.start_date and lr.end_date
      ) into v_on_leave;

      if v_on_leave then
        insert into public.attendance_days (
          organization_id, employee_id, work_date, status, work_location_id
        ) values (
          v_employee.organization_id, v_employee.id, p_work_date, 'on_leave', v_employee.work_location_id
        )
        returning * into v_day;
        v_on_leave_marked := v_on_leave_marked + 1;
      else
        insert into public.attendance_days (
          organization_id, employee_id, work_date, status, work_location_id
        ) values (
          v_employee.organization_id, v_employee.id, p_work_date, 'absent', v_employee.work_location_id
        )
        returning * into v_day;
        v_absent_marked := v_absent_marked + 1;
      end if;
    end if;

    v_processed := v_processed + 1;

    if v_day.status = 'on_leave' then
      continue; -- FR-LV-05: no deduction, regardless of salary being configured
    end if;

    if v_employee.base_salary is null then
      continue;
    end if;

    if v_day.status = 'absent' then
      if coalesce(v_settings.working_days_per_month, 0) = 0 then
        continue;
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
    'on_leave_marked', v_on_leave_marked,
    'deductions_recorded', v_deductions
  );
end;
$$;

comment on function public.run_day_close(date) is
  'FR-PAY-03 day-close job, now also handling FR-LV-05: checks for approved leave before ever marking a day absent. Still idempotent — safe to re-run for the same date. Grant/authorization notes from 0004_payroll.sql (service_role only, never authenticated) are unchanged and still apply.';
