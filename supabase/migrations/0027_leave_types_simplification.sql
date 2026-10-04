-- 0027_leave_types_simplification.sql
-- Phase 27 — Leave Types Simplification & Balance Visibility (FR-LTY-01 .. FR-LTY-06)
--
-- Exactly three leave types per organisation — Annual, Sick, Emergency — each
-- with an admin-set number of days. Employees always see an accurate balance,
-- and the approval / rejection notice states it.
--
--   1. leave_types.type_key ('annual' | 'sick' | 'emergency'): a stable key so
--      other features (Phase 29 charges closure days to Annual) find a type
--      without matching on its display name.
--   2. Emergency is created for every existing organisation (default 5 days)
--      and for every new one. Seeded defaults: Annual 21, Sick 14, Emergency 5.
--   3. Every other type (Compassionate, any "unpaid"/unlimited type, anything
--      an admin added by hand) is ARCHIVED (status = 'inactive'), never
--      deleted: past requests reference it. Archived types disappear from the
--      request form, balance cards, report and CSV, which already filter on
--      status = 'active'. Pending requests on an archived type stay
--      reviewable; they just no longer appear on a balance screen.
--   4. A guard trigger makes the fixed set a database fact, not just a UI
--      choice: no new types, no delete (there is still no delete policy),
--      no rename / re-key / deactivation / "no limit" on the three, and no
--      reviving an archived type. Admins may change only the days.
--   5. leave_balances() gains leave_type_key (stable ordering in the UI).
--   6. The approval / rejection notification states the remaining balance.
--   7. The Phase 25 balance guard also refuses NEW requests on an archived
--      type, so the form cannot be bypassed to book Compassionate leave.
--
-- Unpaid leave is NOT a leave type: an absence without an approved request
-- stays a daily-wage deduction (FR-PAY-04, run_day_close). Nothing changes in
-- run_day_close() in this phase.
--
-- The per-worker overrides and the adjustments ledger from 0026 are unchanged
-- and work for all three types.
--
-- Notification types: this phase adds none (it reuses 'leave_reviewed'), so
-- the notifications_type_check list from 0025 is deliberately left alone.

-- ---------------------------------------------------------------------
-- 1. Stable key
-- ---------------------------------------------------------------------
alter table public.leave_types
  add column type_key text;

alter table public.leave_types
  add constraint leave_types_type_key_check
  check (type_key in ('annual', 'sick', 'emergency'));

comment on column public.leave_types.type_key is
  'FR-LTY-01: stable identifier of the three fixed leave types (annual / sick / emergency). NULL only on archived legacy types (e.g. Compassionate). Features that need a specific type (Phase 29: Annual) match on this, never on the display name.';

-- ---------------------------------------------------------------------
-- 2. Backfill existing organisations (BEFORE the guard trigger exists)
-- ---------------------------------------------------------------------

-- 2a. Key the existing Annual / Sick / Emergency rows by name (case and
--     surrounding spaces ignored). If an organisation somehow has two rows that
--     normalise to the same name, the oldest active one wins.
with ranked as (
  select id,
         lower(btrim(name)) as k,
         row_number() over (
           partition by organization_id, lower(btrim(name))
           order by (status = 'active') desc, created_at, id
         ) as rn
  from public.leave_types
  where lower(btrim(name)) in ('annual', 'sick', 'emergency')
)
update public.leave_types lt
set type_key = r.k
from ranked r
where lt.id = r.id and r.rn = 1;

-- 2b. A losing duplicate would collide with the canonical name chosen in 2c;
--     give it a distinguishable name (it is archived below anyway).
update public.leave_types
set name = btrim(name) || ' (duplicate ' || left(id::text, 8) || ')'
where type_key is null
  and lower(btrim(name)) in ('annual', 'sick', 'emergency');

-- 2c. Canonical names, always active, always with a day limit.
update public.leave_types
set name = case type_key
             when 'annual'    then 'Annual'
             when 'sick'      then 'Sick'
             when 'emergency' then 'Emergency'
           end,
    status = 'active',
    is_unlimited = false
where type_key is not null;

-- 2d. Create whichever of the three an organisation is missing — Emergency for
--     everyone, and Annual / Sick for an organisation that had renamed them.
insert into public.leave_types (organization_id, name, annual_entitlement_days, type_key)
select o.id, d.name, d.days, d.type_key
from public.organizations o
cross join (values
  ('annual',    'Annual',    21),
  ('sick',      'Sick',      14),
  ('emergency', 'Emergency',  5)
) as d(type_key, name, days)
where not exists (
  select 1 from public.leave_types lt
  where lt.organization_id = o.id and lt.type_key = d.type_key
);

-- 2e. Archive everything else. Never delete: past requests reference it.
update public.leave_types
set status = 'inactive'
where type_key is null and status = 'active';

-- One row per organisation per fixed type.
create unique index leave_types_org_type_key
  on public.leave_types (organization_id, type_key)
  where type_key is not null;

-- ---------------------------------------------------------------------
-- 3. New organisations get the three types (Annual 21, Sick 14, Emergency 5)
-- ---------------------------------------------------------------------
create or replace function public.seed_default_leave_types()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.leave_types (organization_id, name, annual_entitlement_days, type_key) values
    (new.id, 'Annual',    21, 'annual'),
    (new.id, 'Sick',      14, 'sick'),
    (new.id, 'Emergency',  5, 'emergency');
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- 4. Guard: the fixed set is enforced at the database
-- ---------------------------------------------------------------------
create or replace function public.leave_types_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if new.type_key is null then
      raise exception 'Leave types are fixed: Annual, Sick and Emergency. New leave types cannot be added.';
    end if;
  else
    if old.type_key is not null then
      if new.type_key is distinct from old.type_key then
        raise exception 'The leave type key cannot be changed.';
      end if;
      if new.organization_id is distinct from old.organization_id then
        raise exception 'A leave type cannot move to another organisation.';
      end if;
      if new.name is distinct from old.name then
        raise exception '% is a fixed leave type and cannot be renamed. You can change its number of days.', old.name;
      end if;
      if new.status is distinct from 'active' then
        raise exception '% is a fixed leave type and cannot be switched off.', old.name;
      end if;
      if new.is_unlimited then
        raise exception '% always has a limit. Set the number of days instead.', old.name;
      end if;
    else
      -- An archived legacy type: history only.
      if new.type_key is not null then
        raise exception 'An archived leave type cannot be turned into one of the fixed types.';
      end if;
      if new.status = 'active' then
        raise exception 'Archived leave types cannot be re-activated.';
      end if;
    end if;
  end if;

  if new.annual_entitlement_days < 0 or new.annual_entitlement_days > 366 then
    raise exception 'Days per year must be between 0 and 366.';
  end if;

  return new;
end;
$$;

create trigger leave_types_guard
  before insert or update on public.leave_types
  for each row execute function public.leave_types_guard();

-- ---------------------------------------------------------------------
-- 5. leave_balances() — same definition as 0026, plus leave_type_key
-- ---------------------------------------------------------------------
-- The return type changes, so the function is dropped and re-created
-- (CREATE OR REPLACE cannot add an output column). Nothing else depends on it:
-- the Phase 25 guard trigger calls it by name at run time.
drop function public.leave_balances(integer, uuid, uuid);

create function public.leave_balances(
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
  remaining       numeric,
  leave_type_key  text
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
           lt.id as leave_type_id, lt.name as leave_type_name, lt.type_key as leave_type_key,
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
         end as remaining,
         b.leave_type_key
  from base b
  left join adj  a on a.employee_id = b.employee_id and a.leave_type_id = b.leave_type_id
  left join used u on u.employee_id = b.employee_id and u.leave_type_id = b.leave_type_id
$$;

revoke execute on function public.leave_balances(integer, uuid, uuid) from public, anon;
grant execute on function public.leave_balances(integer, uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 6. The Phase 25 balance guard — now also refuses NEW requests on an
--    archived type. Everything else is exactly as in 0026.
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

  select name, is_unlimited, status into v_type from public.leave_types where id = new.leave_type_id;

  -- Phase 27: an archived type (e.g. Compassionate) takes no new requests. A
  -- request that is ALREADY pending / approved on one can still be decided
  -- (pending -> approved is the only way such a row reaches this line again).
  if v_type.status is distinct from 'active'
     and (tg_op = 'INSERT' or old.status not in ('pending', 'approved')) then
    raise exception '% leave is no longer available. Please choose Annual, Sick or Emergency.', v_type.name
      using errcode = 'check_violation';
  end if;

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

-- ---------------------------------------------------------------------
-- 7. Notifications that state the balance (requests 5 and 6)
-- ---------------------------------------------------------------------

-- '1 day' / '2.5 days' — the one way days are worded in a notification.
create or replace function public.leave_days_text(p_days numeric)
returns text
language sql
immutable
as $$
  select trim_scale(p_days)::text || case when p_days = 1 then ' day' else ' days' end;
$$;

-- What is left for one worker and one leave type after a decision, per calendar
-- year the request touches: '18 days' or, for a request that spans year-end,
-- '3 days in 2025 and 18 days in 2026'. Empty text for an unlimited type or
-- when nothing can be worked out (the caller then leaves the sentence out).
-- Reads leave_balances(), the same definition /me/leave and the admin report
-- read, so the notice can never disagree with the screen.
create or replace function public.leave_balance_after(
  p_employee uuid, p_leave_type uuid, p_start date, p_end date, p_org uuid)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_year   integer;
  v_first  integer := extract(year from p_start)::int;
  v_last   integer := extract(year from p_end)::int;
  v_multi  boolean := extract(year from p_start) <> extract(year from p_end);
  v_bal    record;
  v_parts  text[] := '{}';
begin
  for v_year in v_first .. v_last loop
    if public.leave_days_in_year(p_org, p_start, p_end, v_year) = 0 then
      continue;
    end if;

    select * into v_bal
    from public.leave_balances(v_year, p_employee) b
    where b.leave_type_id = p_leave_type;

    if not found then
      continue;
    end if;
    if v_bal.remaining is null then
      return ''; -- legacy "no limit" type: there is no balance to state
    end if;

    v_parts := v_parts || (
      public.leave_days_text(v_bal.remaining) || case when v_multi then ' in ' || v_year else '' end
    );
  end loop;

  if coalesce(array_length(v_parts, 1), 0) = 0 then
    return '';
  end if;
  return array_to_string(v_parts, ' and ');
end;
$$;

revoke execute on function public.leave_days_text(numeric) from public, anon;
revoke execute on function public.leave_balance_after(uuid, uuid, date, date, uuid) from public, anon, authenticated;

-- Re-defined from 0006: same trigger, same condition (pending -> approved /
-- rejected), but the body now says how many days it was and what is left.
--   approved: "Your 3 annual days (12 Jan 2026 to 14 Jan 2026) were approved. You have 18 days left."
--   rejected: "... were rejected. The days have been returned to your balance. You have 21 days left."
-- A failure here must never block the decision itself, so errors are swallowed
-- with a WARNING (same policy as the other notification triggers).
create or replace function public.notify_on_leave_reviewed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_type_name text;
  v_days      numeric := coalesce(new.days_requested, 0);
  v_what      text;
  v_left      text;
  v_body      text;
begin
  if not (new.status in ('approved', 'rejected') and old.status = 'pending') then
    return new;
  end if;

  select lower(name) into v_type_name from public.leave_types where id = new.leave_type_id;

  v_what := trim_scale(v_days)::text || ' ' || coalesce(v_type_name, 'leave')
            || case when v_days = 1 then ' day' else ' days' end;

  v_left := public.leave_balance_after(new.employee_id, new.leave_type_id, new.start_date, new.end_date, new.organization_id);

  v_body := format('Your %s (%s to %s) %s %s.',
    v_what,
    to_char(new.start_date, 'DD Mon YYYY'),
    to_char(new.end_date, 'DD Mon YYYY'),
    case when v_days = 1 then 'was' else 'were' end,
    new.status);

  if new.status = 'rejected' then
    v_body := v_body || ' The ' || case when v_days = 1 then 'day has' else 'days have' end || ' been returned to your balance.';
  end if;

  if v_left <> '' then
    v_body := v_body || ' You have ' || v_left || ' left.';
  end if;

  if new.admin_comment is not null and btrim(new.admin_comment) <> '' then
    v_body := v_body || ' Comment: ' || new.admin_comment;
  end if;

  insert into public.notifications (organization_id, profile_id, type, title, body, link)
  values (
    new.organization_id,
    new.employee_id,
    'leave_reviewed',
    case when new.status = 'approved' then 'Leave request approved' else 'Leave request rejected' end,
    v_body,
    '/me/leave'
  );
  return new;
exception when others then
  raise warning 'notify_on_leave_reviewed failed for leave request %: %', new.id, sqlerrm;
  return new;
end;
$$;
