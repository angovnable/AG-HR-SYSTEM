-- 0026_leave_allowances.sql
-- Phase 25 — Leave Allowance Enforcement & Records (FR-LBL-01 .. FR-LBL-08)
--
-- ASSUMPTION carried from the change request (flag at sign-off): "off days"
-- means LEAVE days (annual, sick, ...). Unplanned absences stay in attendance
-- and deductions.
--
-- Single balance definition, used by the database guard, /me/leave, and the
-- admin report alike (all call leave_balances() below):
--
--     remaining = allowance + adjustments - approved days - PENDING days
--
-- Counting pending requests is what stops two simultaneous requests from
-- together exceeding the limit.
--
--   allowance   = per-worker override for that year if one exists, otherwise
--                 the leave type's organisation default, pro-rated for a
--                 worker who started mid-year (nearest half day, one rule
--                 shared with src/lib/leave/balance.ts).
--   adjustments = append-only ledger (carry-over, compensation, corrections).
--   days        = working days only, SPLIT ACROSS CALENDAR YEARS when a
--                 request spans year-end.
--
-- Enforcement is a trigger on leave_requests (insert, re-activation, and
-- approval): a hard block with no admin bypass. An admin who wants to allow
-- more days grants an adjustment, which is recorded in the ledger and audited.

-- ---------------------------------------------------------------------
-- 1. Unlimited leave types (e.g. unpaid leave)
-- ---------------------------------------------------------------------
alter table public.leave_types
  add column is_unlimited boolean not null default false;

comment on column public.leave_types.is_unlimited is
  'FR-LBL: when true this type has no limit (e.g. unpaid leave) and is never blocked, whatever annual_entitlement_days says.';

-- ---------------------------------------------------------------------
-- 2. Per-worker overrides
-- ---------------------------------------------------------------------
create table public.leave_allowances (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id),
  employee_id      uuid not null references public.profiles (id),
  leave_type_id    uuid not null references public.leave_types (id),
  year             integer not null check (year between 2000 and 2100),
  days             numeric(5, 1) not null check (days >= 0),
  note             text,
  set_by           uuid references public.profiles (id),
  set_at           timestamptz not null default now(),
  unique (employee_id, leave_type_id, year)
);

comment on table public.leave_allowances is
  'FR-LBL-01: optional per-worker override of a leave type''s annual allowance for one calendar year. The override is the WHOLE allowance for that year (not pro-rated). Written only by set_leave_allowance() / clear_leave_allowance(), which audit every change.';

alter table public.leave_allowances enable row level security;

create policy "leave_allowances_select"
  on public.leave_allowances for select to authenticated
  using (
    public.is_super_admin()
    or (organization_id = public.current_org_id() and (employee_id = auth.uid() or public.is_org_staff()))
  );

-- ---------------------------------------------------------------------
-- 3. Adjustments ledger (append-only)
-- ---------------------------------------------------------------------
create table public.leave_adjustments (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id),
  employee_id      uuid not null references public.profiles (id),
  leave_type_id    uuid not null references public.leave_types (id),
  year             integer not null check (year between 2000 and 2100),
  days             numeric(5, 1) not null check (days <> 0),
  reason           text not null check (length(btrim(reason)) > 0),
  created_by       uuid not null references public.profiles (id),
  created_at       timestamptz not null default now()
);

comment on table public.leave_adjustments is
  'FR-LBL-02: append-only ledger of +/- days (carry-over, compensation days, corrections). A balance is never edited directly; to undo an entry, add an opposite one. Update and delete are blocked by trigger.';

create index leave_adjustments_lookup on public.leave_adjustments (employee_id, leave_type_id, year);

alter table public.leave_adjustments enable row level security;

create policy "leave_adjustments_select"
  on public.leave_adjustments for select to authenticated
  using (
    public.is_super_admin()
    or (organization_id = public.current_org_id() and (employee_id = auth.uid() or public.is_org_staff()))
  );

create or replace function public.leave_adjustments_append_only()
returns trigger
language plpgsql
as $$
begin
  raise exception 'Leave adjustments cannot be edited or deleted. Add an opposite adjustment to correct one.';
end;
$$;

create trigger leave_adjustments_no_update
  before update or delete on public.leave_adjustments
  for each row execute function public.leave_adjustments_append_only();

-- ---------------------------------------------------------------------
-- 4. Shared calculation helpers
-- ---------------------------------------------------------------------

-- Working days of [p_start, p_end] that fall inside calendar year p_year,
-- using the organisation's configured working days (same rule as
-- leave_requests_compute_days). This is the year-end split (FR-LBL-05).
create or replace function public.leave_days_in_year(p_org uuid, p_start date, p_end date, p_year integer)
returns numeric
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_working smallint[];
  v_from    date := greatest(p_start, make_date(p_year, 1, 1));
  v_to      date := least(p_end, make_date(p_year, 12, 31));
  v_count   integer;
begin
  if v_from > v_to then
    return 0;
  end if;

  select working_days_of_week into v_working
  from public.organization_settings where organization_id = p_org;
  if v_working is null then
    v_working := '{1,2,3,4,5,6}';
  end if;

  select count(*) into v_count
  from generate_series(v_from, v_to, interval '1 day') as d
  where extract(dow from d)::int = any (v_working);

  return v_count;
end;
$$;

-- Pro-rated allowance for a worker who starts mid-year, rounded to the
-- NEAREST HALF DAY (halves round up). Integer arithmetic only, so the same
-- inputs give the same answer here and in prorateAllowance() (TypeScript).
create or replace function public.leave_prorated_days(p_entitlement numeric, p_start date, p_year integer)
returns numeric
language plpgsql
immutable
as $$
declare
  v_year_start   date := make_date(p_year, 1, 1);
  v_year_end     date := make_date(p_year, 12, 31);
  v_days_in_year integer := v_year_end - v_year_start + 1;
  v_remaining    integer;
  v_num          numeric;
  v_den          numeric;
begin
  if p_start is null or p_start <= v_year_start then
    return p_entitlement;
  end if;
  if p_start > v_year_end then
    return 0;
  end if;

  v_remaining := v_year_end - p_start + 1;
  -- entitlement in tenths x remaining days, doubled => value measured in halves
  v_num := round(p_entitlement * 10) * v_remaining * 2;
  v_den := v_days_in_year * 10;
  return floor((2 * v_num + v_den) / (2 * v_den)) / 2.0;
end;
$$;

-- ---------------------------------------------------------------------
-- 5. leave_balances — THE balance definition
-- ---------------------------------------------------------------------
-- SECURITY INVOKER on purpose: called from a page, row-level security limits
-- an employee to their own rows and staff to their organisation, so the
-- employee's /me/leave and the admin report read exactly the same figures.
-- Called from the SECURITY DEFINER guard trigger below, it runs as the table
-- owner and sees everything it needs.
create or replace function public.leave_balances(
  p_year integer,
  p_employee uuid default null,
  p_exclude_request uuid default null)
returns table (
  employee_id     uuid,
  organization_id uuid,
  department_id   uuid,
  leave_type_id   uuid,
  leave_type_name text,
  type_active     boolean,
  is_unlimited    boolean,
  year            integer,
  entitlement     numeric,
  override_days   numeric,
  allowance       numeric,
  adjustments     numeric,
  approved        numeric,
  pending         numeric,
  remaining       numeric
)
language sql
stable
set search_path = public
as $$
  with emp as (
    select p.id, p.organization_id, p.department_id, p.contract_start_date
    from public.profiles p
    where (p_employee is not null and p.id = p_employee)
       or (p_employee is null and p.status = 'active' and p.role <> 'super_admin' and p.organization_id is not null)
  ),
  base as (
    select e.id as employee_id, e.organization_id, e.department_id,
           lt.id as leave_type_id, lt.name as leave_type_name,
           (lt.status = 'active') as type_active, lt.is_unlimited,
           lt.annual_entitlement_days as entitlement,
           public.leave_prorated_days(lt.annual_entitlement_days, e.contract_start_date, p_year) as prorated,
           la.days as override_days
    from emp e
    join public.leave_types lt on lt.organization_id = e.organization_id
    left join public.leave_allowances la
      on la.employee_id = e.id and la.leave_type_id = lt.id and la.year = p_year
  ),
  adj as (
    select a.employee_id, a.leave_type_id, sum(a.days) as days
    from public.leave_adjustments a
    where a.year = p_year and (p_employee is null or a.employee_id = p_employee)
    group by a.employee_id, a.leave_type_id
  ),
  used as (
    select lr.employee_id, lr.leave_type_id,
           sum(case when lr.status = 'approved' then d.days else 0 end) as approved,
           sum(case when lr.status = 'pending'  then d.days else 0 end) as pending
    from public.leave_requests lr
    cross join lateral (
      select public.leave_days_in_year(lr.organization_id, lr.start_date, lr.end_date, p_year) as days
    ) d
    where lr.status in ('approved', 'pending')
      and lr.start_date <= make_date(p_year, 12, 31)
      and lr.end_date   >= make_date(p_year, 1, 1)
      and (p_employee is null or lr.employee_id = p_employee)
      and (p_exclude_request is null or lr.id <> p_exclude_request)
    group by lr.employee_id, lr.leave_type_id
  )
  select b.employee_id, b.organization_id, b.department_id, b.leave_type_id, b.leave_type_name,
         b.type_active, b.is_unlimited, p_year,
         b.entitlement, b.override_days,
         coalesce(b.override_days, b.prorated) as allowance,
         coalesce(a.days, 0) as adjustments,
         coalesce(u.approved, 0) as approved,
         coalesce(u.pending, 0) as pending,
         case when b.is_unlimited then null
              else coalesce(b.override_days, b.prorated) + coalesce(a.days, 0)
                   - coalesce(u.approved, 0) - coalesce(u.pending, 0)
         end as remaining
  from base b
  left join adj  a on a.employee_id = b.employee_id and a.leave_type_id = b.leave_type_id
  left join used u on u.employee_id = b.employee_id and u.leave_type_id = b.leave_type_id
$$;

-- ---------------------------------------------------------------------
-- 6. The guard: hard block at the database (FR-LBL-03 / FR-LBL-04)
-- ---------------------------------------------------------------------
create or replace function public.leave_requests_enforce_balance()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_type   record;
  v_year   integer;
  v_need   numeric;
  v_bal    record;
begin
  -- Only requests that would hold days (pending / approved) are checked.
  if new.status not in ('pending', 'approved') then
    return new;
  end if;

  -- An edit that changes nothing about the days (e.g. an admin comment) is not re-checked.
  if tg_op = 'UPDATE'
     and old.status in ('pending', 'approved')
     and new.status = old.status
     and new.start_date = old.start_date
     and new.end_date = old.end_date
     and new.leave_type_id = old.leave_type_id
     and new.employee_id = old.employee_id then
    return new;
  end if;

  select name, is_unlimited into v_type from public.leave_types where id = new.leave_type_id;
  if v_type.is_unlimited then
    return new;
  end if;

  -- Serialise requests for the same worker + type, so two simultaneous
  -- submissions cannot both read "enough left" and together exceed it. The
  -- lock is released at commit; the next waiter then sees the first row.
  perform pg_advisory_xact_lock(hashtextextended(new.employee_id::text || ':' || new.leave_type_id::text, 0));

  for v_year in extract(year from new.start_date)::int .. extract(year from new.end_date)::int loop
    v_need := public.leave_days_in_year(new.organization_id, new.start_date, new.end_date, v_year);
    continue when v_need = 0;

    select * into v_bal
    from public.leave_balances(v_year, new.employee_id, case when tg_op = 'UPDATE' then new.id else null end) b
    where b.leave_type_id = new.leave_type_id;

    if v_bal.remaining is not null and v_bal.remaining < v_need then
      raise exception 'Not enough % leave for %: this request needs % day(s) but only % remain. An administrator can grant extra days with a recorded adjustment.',
        v_type.name, v_year, trim_scale(v_need), trim_scale(greatest(v_bal.remaining, 0))
        using errcode = 'check_violation';
    end if;
  end loop;

  return new;
end;
$$;

create trigger leave_requests_enforce_balance
  before insert or update on public.leave_requests
  for each row execute function public.leave_requests_enforce_balance();

-- ---------------------------------------------------------------------
-- 7. Admin writes (audited) — the only way to change overrides/adjustments
-- ---------------------------------------------------------------------
create or replace function public.leave_assert_admin_target(p_employee uuid, p_leave_type uuid, p_year integer)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid := public.current_org_id();
begin
  if auth.uid() is null or not (public.is_org_staff() or public.is_super_admin()) then
    raise exception 'Only an administrator can change leave allowances.';
  end if;
  if p_year is null or p_year < 2000 or p_year > 2100 then
    raise exception 'Invalid leave year.';
  end if;
  if not exists (select 1 from public.profiles where id = p_employee and organization_id = v_org) then
    raise exception 'Employee not found in your organisation.';
  end if;
  if not exists (select 1 from public.leave_types where id = p_leave_type and organization_id = v_org) then
    raise exception 'Leave type not found in your organisation.';
  end if;
  return v_org;
end;
$$;

create or replace function public.set_leave_allowance(
  p_employee uuid, p_leave_type uuid, p_year integer, p_days numeric, p_note text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org      uuid := public.leave_assert_admin_target(p_employee, p_leave_type, p_year);
  v_previous numeric;
  v_id       uuid;
begin
  if p_days is null or p_days < 0 then
    raise exception 'Allowance must be zero or more days.';
  end if;

  select days into v_previous from public.leave_allowances
  where employee_id = p_employee and leave_type_id = p_leave_type and year = p_year;

  insert into public.leave_allowances (organization_id, employee_id, leave_type_id, year, days, note, set_by)
  values (v_org, p_employee, p_leave_type, p_year, p_days, nullif(btrim(p_note), ''), auth.uid())
  on conflict (employee_id, leave_type_id, year)
  do update set days = excluded.days, note = excluded.note, set_by = excluded.set_by, set_at = now()
  returning id into v_id;

  insert into public.audit_log (organization_id, actor_id, action, target_table, target_id, reason, metadata)
  values (v_org, auth.uid(), 'leave_allowance_set', 'leave_allowances', v_id, nullif(btrim(p_note), ''),
          jsonb_build_object('employee_id', p_employee, 'leave_type_id', p_leave_type, 'year', p_year,
                             'previous_days', v_previous, 'days', p_days));
  return v_id;
end;
$$;

create or replace function public.clear_leave_allowance(p_employee uuid, p_leave_type uuid, p_year integer)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org      uuid := public.leave_assert_admin_target(p_employee, p_leave_type, p_year);
  v_id       uuid;
  v_previous numeric;
begin
  delete from public.leave_allowances
  where employee_id = p_employee and leave_type_id = p_leave_type and year = p_year
  returning id, days into v_id, v_previous;

  if not found then
    return;
  end if;

  insert into public.audit_log (organization_id, actor_id, action, target_table, target_id, metadata)
  values (v_org, auth.uid(), 'leave_allowance_cleared', 'leave_allowances', v_id,
          jsonb_build_object('employee_id', p_employee, 'leave_type_id', p_leave_type, 'year', p_year,
                             'previous_days', v_previous));
end;
$$;

create or replace function public.add_leave_adjustment(
  p_employee uuid, p_leave_type uuid, p_year integer, p_days numeric, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid := public.leave_assert_admin_target(p_employee, p_leave_type, p_year);
  v_id  uuid;
begin
  if p_days is null or p_days = 0 then
    raise exception 'An adjustment must be more or less than zero days.';
  end if;
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'A reason is required for every adjustment.';
  end if;

  insert into public.leave_adjustments (organization_id, employee_id, leave_type_id, year, days, reason, created_by)
  values (v_org, p_employee, p_leave_type, p_year, p_days, btrim(p_reason), auth.uid())
  returning id into v_id;

  insert into public.audit_log (organization_id, actor_id, action, target_table, target_id, reason, metadata)
  values (v_org, auth.uid(), 'leave_adjustment_added', 'leave_adjustments', v_id, btrim(p_reason),
          jsonb_build_object('employee_id', p_employee, 'leave_type_id', p_leave_type, 'year', p_year, 'days', p_days));
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------
-- 8. Grants
-- ---------------------------------------------------------------------
revoke execute on function public.leave_assert_admin_target(uuid, uuid, integer) from public, anon, authenticated;
revoke execute on function public.set_leave_allowance(uuid, uuid, integer, numeric, text) from public, anon;
revoke execute on function public.clear_leave_allowance(uuid, uuid, integer) from public, anon;
revoke execute on function public.add_leave_adjustment(uuid, uuid, integer, numeric, text) from public, anon;
revoke execute on function public.leave_balances(integer, uuid, uuid) from public, anon;
revoke execute on function public.leave_days_in_year(uuid, date, date, integer) from public, anon;
grant execute on function public.set_leave_allowance(uuid, uuid, integer, numeric, text) to authenticated;
grant execute on function public.clear_leave_allowance(uuid, uuid, integer) to authenticated;
grant execute on function public.add_leave_adjustment(uuid, uuid, integer, numeric, text) to authenticated;
grant execute on function public.leave_balances(integer, uuid, uuid) to authenticated;
grant execute on function public.leave_days_in_year(uuid, date, date, integer) to authenticated;
