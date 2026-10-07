-- 0030_company_closures.sql
-- Phase 29 — Company Closure Days Against Annual Leave (FR-CLS-01 .. FR-CLS-09)
--
-- The admin declares when the organisation is closed; those WORKING days come
-- off every employee's ANNUAL leave automatically.
--
--   remaining = allowance + adjustments - approved - pending - closure days
--
--   * company_closures / closure_exemptions: the closure and the named staff
--     who must work through it (skeleton crew). Written ONLY by the three
--     audited SECURITY DEFINER functions below; there is no insert / update /
--     delete policy, so a direct API call cannot rewrite everyone's balance.
--   * closure_charge_dates(): THE definition of "which dates are charged to
--     which employee": dates inside the closure that are working days per the
--     organisation's work week, are NOT declared public holidays, fall on or
--     after the employee's start date, and are not exempted. Everything else
--     (balances, leave-day counts, the TypeScript preview) agrees with it.
--   * Dynamic, not a row per employee: editing or deleting a closure corrects
--     every balance at once. A closure spanning two years splits by calendar
--     year (leave_balances() is per year). Only Annual is charged.
--   * leave_days_in_year() and leave_requests_compute_days() now take the
--     employee, so a leave request overlapping a closure is not charged twice.
--   * non_deductible_day_reason() gains the 'closure_day' branch (the marked
--     Phase 29 extension point of 0028). run_day_close() is NOT redefined: it
--     already asks that function, so closure days produce no absence or
--     lateness for non-exempt staff and exempt staff keep normal rules.
--   * Shortfall (decided: the admin adjusts): a balance can go negative; the
--     Phase 25 guard then blocks further Annual requests until the admin adds a
--     recorded adjustment. The report lists those employees.
--   * Edits and deletes of a closure that has started (or is moved into the
--     past) require a reason and are audit-logged.
--   * Notifications: one new type, 'company_closure'. The constraint is
--     restated IN FULL (0028 list + the new type).
--
-- Go-live gate (guide, judgement call 9): charging a shutdown to annual leave
-- is a legal question for the client to confirm against employment contracts
-- and Kenyan labour law before they use this on real data.

-- ---------------------------------------------------------------------
-- 1. Notification types — FULL list restated (0028 is the latest). Only
--    addition: 'company_closure'.
-- ---------------------------------------------------------------------
alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type in (
    'deduction_applied', 'leave_reviewed', 'leave_pending', 'day_close_summary',
    'document_expiring', 'contract_expiring', 'new_message', 'pay_period_blocked',
    'bonus_awarded', 'bonus_reversed', 'deduction_reversed', 'pay_summary',
    'payslip_ready',
    'lateness_deduction_admin',
    'company_closure'
  ));

-- ---------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------
create table public.company_closures (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id),
  name             text not null check (length(btrim(name)) > 0),
  start_date       date not null,
  end_date         date not null,
  created_by       uuid references public.profiles (id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  constraint company_closures_valid_range check (end_date >= start_date),
  -- Guards against a typo (a closure "until 2037") silently emptying everyone's leave.
  constraint company_closures_max_span check (end_date - start_date <= 120)
);

comment on table public.company_closures is
  'FR-CLS-01: a declared company closure. Its working days (work week, minus public holidays) are charged to every non-exempt employee''s ANNUAL leave, dynamically, through closure_charge_dates() / leave_balances(). Written only by create_/update_/delete_company_closure(), which audit every change.';

create index company_closures_org_dates on public.company_closures (organization_id, start_date, end_date);

create trigger company_closures_set_updated_at
  before update on public.company_closures
  for each row execute function public.set_updated_at();

alter table public.company_closures enable row level security;

-- Every member of the organisation can read closures (an employee's leave page
-- explains the deduction). No write policies: see the functions below.
create policy "company_closures_select"
  on public.company_closures for select to authenticated
  using (public.is_super_admin() or organization_id = public.current_org_id());

create table public.closure_exemptions (
  closure_id       uuid not null references public.company_closures (id) on delete cascade,
  employee_id      uuid not null references public.profiles (id),
  organization_id  uuid not null references public.organizations (id),
  created_at       timestamptz not null default now(),
  primary key (closure_id, employee_id)
);

comment on table public.closure_exemptions is
  'FR-CLS-08: staff who work through a closure (security, skeleton crew). Not charged annual leave for it, and normal attendance rules apply to them on its days.';

create index closure_exemptions_employee on public.closure_exemptions (employee_id);

alter table public.closure_exemptions enable row level security;

create policy "closure_exemptions_select"
  on public.closure_exemptions for select to authenticated
  using (
    public.is_super_admin()
    or (organization_id = public.current_org_id() and (employee_id = auth.uid() or public.is_org_staff()))
  );

-- ---------------------------------------------------------------------
-- 3. closure_charge_dates — THE charge rule
--    SECURITY INVOKER (like leave_balances): under RLS an employee sees only
--    their own rows, staff see their organisation. Called from the SECURITY
--    DEFINER functions below it runs as the owner and sees everything.
--    p_employee NULL = every active non-super-admin employee (the same set as
--    leave_balances()).
-- ---------------------------------------------------------------------
create or replace function public.closure_charge_dates(
  p_from date,
  p_to date,
  p_employee uuid default null)
returns table (employee_id uuid, closure_id uuid, charge_date date)
language sql
stable
set search_path = public
as $$
  select e.id, c.id, g.d::date
  from public.company_closures c
  join public.organization_settings s on s.organization_id = c.organization_id
  join public.profiles e
    on e.organization_id = c.organization_id
   and ((p_employee is not null and e.id = p_employee)
        or (p_employee is null and e.status = 'active' and e.role <> 'super_admin'))
  cross join lateral generate_series(
    greatest(c.start_date, p_from)::timestamp,
    least(c.end_date, p_to)::timestamp,
    interval '1 day') as g(d)
  where extract(dow from g.d)::int = any (s.working_days_of_week)
    and not exists (
      select 1 from public.public_holidays h
      where h.organization_id = c.organization_id and h.holiday_date = g.d::date)
    and (e.contract_start_date is null or g.d::date >= e.contract_start_date)
    and not exists (
      select 1 from public.closure_exemptions x
      where x.closure_id = c.id and x.employee_id = e.id)
$$;

comment on function public.closure_charge_dates(date, date, uuid) is
  'FR-CLS-02/03/06/08: the dates charged to annual leave, per employee and closure: working days of the organisation''s work week, not a declared public holiday, on/after the employee''s start date, employee not exempted. The single definition shared by leave_balances(), leave_days_in_year(), leave_requests_compute_days() and (mirrored) previewClosure() in src/lib/closures/preview.ts.';

revoke execute on function public.closure_charge_dates(date, date, uuid) from public, anon;
grant execute on function public.closure_charge_dates(date, date, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 4. leave_days_in_year — now takes the employee, so closure days (already
--    charged to Annual) are not charged a second time as leave. Same body as
--    0026 plus the subtraction. The 4-argument form is dropped and replaced by
--    this 5-argument one whose last parameter defaults to NULL, so a call with
--    four arguments still works (and means "no closure subtraction").
-- ---------------------------------------------------------------------
drop function public.leave_days_in_year(uuid, date, date, integer);

create function public.leave_days_in_year(
  p_org uuid, p_start date, p_end date, p_year integer, p_employee uuid default null)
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
  v_closure integer := 0;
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

  -- Phase 29 (FR-CLS-07): a closure date is a non-working day for leave. Closure
  -- dates are always working days of the work week, so they are inside v_count.
  if p_employee is not null then
    select count(distinct cd.charge_date) into v_closure
    from public.closure_charge_dates(v_from, v_to, p_employee) cd;
  end if;

  return greatest(v_count - v_closure, 0);
end;
$$;

revoke execute on function public.leave_days_in_year(uuid, date, date, integer, uuid) from public, anon;
grant execute on function public.leave_days_in_year(uuid, date, date, integer, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 5. leave_requests_compute_days — 0005 body; days_requested no longer counts
--    closure days for that employee.
-- ---------------------------------------------------------------------
create or replace function public.leave_requests_compute_days()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_working_days smallint[];
  v_count integer := 0;
  v_closure integer := 0;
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

  -- Phase 29: days the company is closed are charged to Annual as a closure,
  -- never a second time as leave.
  select count(distinct cd.charge_date) into v_closure
  from public.closure_charge_dates(new.start_date, new.end_date, new.employee_id) cd;

  new.days_requested := greatest(v_count - v_closure, 0);
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- 6. leave_balances — 0027 definition plus closure_days. Annual only.
--    The return type changes, so drop and re-create (grants restored).
-- ---------------------------------------------------------------------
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
  leave_type_key  text,
  closure_days    numeric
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
      select public.leave_days_in_year(lr.organization_id, lr.start_date, lr.end_date, p_year, lr.employee_id) as days
    ) d
    where lr.status in ('approved', 'pending')
      and lr.start_date <= make_date(p_year, 12, 31)
      and lr.end_date   >= make_date(p_year, 1, 1)
      and (p_employee is null or lr.employee_id = p_employee)
      and (p_exclude_request is null or lr.id <> p_exclude_request)
    group by lr.employee_id, lr.leave_type_id
  ),
  closure as (
    select cd.employee_id, count(distinct cd.charge_date) as days
    from public.closure_charge_dates(make_date(p_year, 1, 1), make_date(p_year, 12, 31), p_employee) cd
    group by cd.employee_id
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
                   - (case when b.leave_type_key = 'annual' then coalesce(cl.days, 0) else 0 end)
         end as remaining,
         b.leave_type_key,
         (case when b.leave_type_key = 'annual' then coalesce(cl.days, 0) else 0 end)::numeric as closure_days
  from base b
  left join adj     a  on a.employee_id  = b.employee_id and a.leave_type_id = b.leave_type_id
  left join used    u  on u.employee_id  = b.employee_id and u.leave_type_id = b.leave_type_id
  left join closure cl on cl.employee_id = b.employee_id
$$;

comment on function public.leave_balances(integer, uuid, uuid) is
  'THE leave balance definition (0026, Phase 27 key, Phase 29 closures): remaining = allowance + adjustments - approved - pending - closure_days. closure_days is non-zero only for the Annual type (FR-CLS-06). Mirrored by computeRemaining() in src/lib/leave/balance.ts.';

revoke execute on function public.leave_balances(integer, uuid, uuid) from public, anon;
grant execute on function public.leave_balances(integer, uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 7. The balance guard — 0027 body; the only change is that the request's days
--    are counted for THIS employee (closure dates excluded).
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
  -- request that is ALREADY pending / approved on one can still be decided.
  if v_type.status is distinct from 'active'
     and (tg_op = 'INSERT' or old.status not in ('pending', 'approved')) then
    raise exception '% leave is no longer available. Please choose Annual, Sick or Emergency.', v_type.name
      using errcode = 'check_violation';
  end if;

  if v_type.is_unlimited then
    return new;
  end if;

  -- Serialise requests for the same worker + type (see 0026).
  perform pg_advisory_xact_lock(hashtextextended(new.employee_id::text || ':' || new.leave_type_id::text, 0));

  for v_year in extract(year from new.start_date)::int .. extract(year from new.end_date)::int loop
    v_need := public.leave_days_in_year(new.organization_id, new.start_date, new.end_date, v_year, new.employee_id);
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
-- 8. leave_balance_after — 0027 body; days counted for the employee.
-- ---------------------------------------------------------------------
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
    if public.leave_days_in_year(p_org, p_start, p_end, v_year, p_employee) = 0 then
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

-- ---------------------------------------------------------------------
-- 9. non_deductible_day_reason — 0028 body plus the 'closure_day' branch.
--    run_day_close(), record_clock_event() and every other caller pick it up
--    with no further change. Employees exempted from a closure do not match, so
--    normal attendance rules apply to them (FR-CLS-08).
--
--    A closure day is non-deductible for every non-exempt employee, including
--    one whose start date is after the day (the company was shut either way);
--    only the ANNUAL LEAVE charge is limited to days on/after the start date.
-- ---------------------------------------------------------------------
create or replace function public.non_deductible_day_reason(p_employee_id uuid, p_work_date date)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_org uuid;
begin
  select organization_id into v_org from public.profiles where id = p_employee_id;
  if v_org is null then
    return null;
  end if;

  -- 1. Public holiday (FR-REP-03).
  if exists (
    select 1 from public.public_holidays
    where organization_id = v_org and holiday_date = p_work_date
  ) then
    return 'public_holiday';
  end if;

  -- 2. Company closure day (Phase 29, FR-CLS-05), unless this employee is exempt.
  if exists (
    select 1 from public.company_closures c
    where c.organization_id = v_org
      and p_work_date between c.start_date and c.end_date
      and not exists (
        select 1 from public.closure_exemptions x
        where x.closure_id = c.id and x.employee_id = p_employee_id)
  ) then
    return 'closure_day';
  end if;

  -- EXTENSION POINT (Phase 31): day after an approved night shift
  --   -> return 'post_night_shift'. Note guide judgement call #11: while the
  --      shift is still pending the deduction is HELD, not skipped; that needs a
  --      third outcome, so extend the return type deliberately rather than
  --      overloading NULL.

  return null;
end;
$$;

comment on function public.non_deductible_day_reason(uuid, date) is
  'The single "is this a non-deductible day for this employee?" rule. Today: public holidays (0028) and company closure days for non-exempt staff (0030, Phase 29). Phase 31 (post night shift) extends it at the marked extension point. NULL = normal deductible day.';

-- ---------------------------------------------------------------------
-- 10. Internal helpers (no grants: only the SECURITY DEFINER writers call them)
-- ---------------------------------------------------------------------

-- Who is charged what for one closure: {"<employee uuid>": {"2025": 6, "2026": 2}}.
create or replace function public.closure_days_json(p_closure uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with per_year as (
    select cd.employee_id, extract(year from cd.charge_date)::int as yr, count(distinct cd.charge_date)::int as n
    from public.company_closures c
    cross join lateral public.closure_charge_dates(c.start_date, c.end_date, null) cd
    where c.id = p_closure and cd.closure_id = c.id
    group by cd.employee_id, extract(year from cd.charge_date)
  ),
  per_employee as (
    select employee_id, jsonb_object_agg(yr::text, n) as years
    from per_year group by employee_id
  )
  select coalesce(jsonb_object_agg(employee_id::text, years), '{}'::jsonb) from per_employee
$$;

-- '6 days' or '6 days (4 in 2025 and 2 in 2026)' from {"2025": 4, "2026": 2}.
create or replace function public.closure_days_text(p_years jsonb)
returns text
language plpgsql
immutable
as $$
declare
  v_total integer := 0;
  v_parts text[] := '{}';
  r record;
begin
  for r in select key, value::int as n from jsonb_each_text(coalesce(p_years, '{}'::jsonb)) as t(key, value) order by key loop
    v_total := v_total + r.n;
    v_parts := v_parts || (r.n || ' in ' || r.key);
  end loop;
  if v_total = 0 then
    return '0 days';
  end if;
  return public.leave_days_text(v_total)
    || case when array_length(v_parts, 1) > 1 then ' (' || array_to_string(v_parts, ' and ') || ')' else '' end;
end;
$$;

-- The closing sentence of a notice, from the employee's remaining ANNUAL days
-- for each given year (leave_balances(), the figure the screens show):
--   ' You have 15 days of annual leave left.'
--   ' You have 3 days in 2025 and 18 days in 2026 of annual leave left.'
--   ' Your annual leave balance is short by 3 days; an administrator will make an adjustment.'
-- (a negative balance is never printed as "-3 days"). Empty when nothing can be worked out.
create or replace function public.closure_balance_text(p_employee uuid, p_years int[])
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_year  integer;
  v_bal   record;
  v_ok    text[] := '{}';
  v_short text[] := '{}';
  v_multi boolean := coalesce(array_length(p_years, 1), 0) > 1;
  v_sfx   text;
begin
  foreach v_year in array coalesce(p_years, '{}') loop
    select * into v_bal from public.leave_balances(v_year, p_employee) b where b.leave_type_key = 'annual';
    if not found or v_bal.remaining is null then
      continue;
    end if;
    v_sfx := case when v_multi then ' in ' || v_year else '' end;
    if v_bal.remaining < 0 then
      v_short := v_short || (public.leave_days_text(-v_bal.remaining) || v_sfx);
    else
      v_ok := v_ok || (public.leave_days_text(v_bal.remaining) || v_sfx);
    end if;
  end loop;

  if coalesce(array_length(v_short, 1), 0) > 0 then
    return ' Your annual leave balance is short by ' || array_to_string(v_short, ' and ')
           || '; an administrator will make an adjustment.';
  end if;
  if coalesce(array_length(v_ok, 1), 0) > 0 then
    return ' You have ' || array_to_string(v_ok, ' and ') || ' of annual leave left.';
  end if;
  return '';
end;
$$;

-- One notice per affected employee: those charged before OR after the change,
-- skipping anyone whose charge did not change. Never allowed to abort the
-- admin's save (same failure policy as the other notification writers).
create or replace function public.closure_send_notices(
  p_org uuid, p_kind text, p_name text, p_start date, p_end date,
  p_before jsonb, p_after jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_emp     text;
  v_before  jsonb;
  v_after   jsonb;
  v_years   int[];
  v_when    text := to_char(p_start, 'DD Mon YYYY') || ' to ' || to_char(p_end, 'DD Mon YYYY');
  v_left    text;
  v_body    text;
  v_title   text;
  v_count   integer := 0;
begin
  for v_emp in
    select k from (
      select jsonb_object_keys(coalesce(p_before, '{}'::jsonb)) as k
      union
      select jsonb_object_keys(coalesce(p_after, '{}'::jsonb))
    ) s
  loop
    v_before := p_before -> v_emp;
    v_after  := p_after -> v_emp;
    if v_before is not distinct from v_after then
      continue; -- nothing changed for this person
    end if;
    if not exists (select 1 from public.profiles where id = v_emp::uuid and status = 'active') then
      continue;
    end if;

    select array_agg(distinct y::int order by y::int) into v_years
    from (
      select jsonb_object_keys(coalesce(v_before, '{}'::jsonb)) as y
      union
      select jsonb_object_keys(coalesce(v_after, '{}'::jsonb))
    ) ys;

    v_left := public.closure_balance_text(v_emp::uuid, v_years);

    if p_kind = 'created' then
      v_title := 'Company closure announced';
      v_body := format('The company will be closed from %s (%s). %s of annual leave %s charged for it.',
        v_when, p_name, public.closure_days_text(v_after),
        case when (select coalesce(sum(value::int), 0) from jsonb_each_text(v_after)) = 1 then 'is' else 'are' end);
    elsif p_kind = 'updated' then
      v_title := 'Company closure updated';
      if v_after is null then
        v_body := format('The company closure "%s" (%s) was changed and no longer affects your annual leave.', p_name, v_when);
      else
        v_body := format('The company closure "%s" was changed to %s. %s of annual leave %s now charged for it%s.',
          p_name, v_when, public.closure_days_text(v_after),
          case when (select coalesce(sum(value::int), 0) from jsonb_each_text(v_after)) = 1 then 'is' else 'are' end,
          case when v_before is null then '' else ' (was ' || public.closure_days_text(v_before) || ')' end);
      end if;
    else
      v_title := 'Company closure cancelled';
      v_body := format('The company closure "%s" (%s) was cancelled. The %s charged to your annual leave %s returned.',
        p_name, v_when, public.closure_days_text(v_before),
        case when (select coalesce(sum(value::int), 0) from jsonb_each_text(v_before)) = 1 then 'was' else 'were' end);
    end if;

    v_body := v_body || v_left;

    insert into public.notifications (organization_id, profile_id, type, title, body, link)
    values (p_org, v_emp::uuid, 'company_closure', v_title, v_body, '/me/leave');
    v_count := v_count + 1;
  end loop;
  return v_count;
exception when others then
  raise warning 'closure_send_notices failed for closure "%": %', p_name, sqlerrm;
  return v_count;
end;
$$;

-- Facts the admin should know right after a save, returned to the screen:
--   shortfall_employees  employees whose Annual balance is now below zero in a year the closure touches
--   existing_deductions  automatic late/absent deductions already written on closure days
--                        (a closure created or moved over days that already ran through
--                        day-close); NOT reversed automatically, because they may sit in a
--                        closed pay period. The admin reverses them on the Payroll page.
create or replace function public.closure_save_facts(p_closure uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_c         public.company_closures%rowtype;
  v_short     integer := 0;
  v_deduct    integer := 0;
  v_year      integer;
begin
  select * into v_c from public.company_closures where id = p_closure;
  if not found then
    return jsonb_build_object('shortfall_employees', 0, 'existing_deductions', 0);
  end if;

  for v_year in extract(year from v_c.start_date)::int .. extract(year from v_c.end_date)::int loop
    v_short := greatest(v_short, (
      select count(*)::int
      from public.leave_balances(v_year) b
      where b.organization_id = v_c.organization_id
        and b.leave_type_key = 'annual' and b.closure_days > 0 and b.remaining < 0));
  end loop;

  select count(*)::int into v_deduct
  from public.deductions d
  where d.organization_id = v_c.organization_id
    and d.is_reversed = false
    and d.deduction_type in ('late', 'absent')
    and d.work_date between v_c.start_date and v_c.end_date
    and public.non_deductible_day_reason(d.employee_id, d.work_date) = 'closure_day';

  return jsonb_build_object('shortfall_employees', v_short, 'existing_deductions', v_deduct);
end;
$$;

revoke all on function public.closure_days_json(uuid) from public, anon, authenticated;
revoke all on function public.closure_days_text(jsonb) from public, anon, authenticated;
revoke all on function public.closure_balance_text(uuid, int[]) from public, anon, authenticated;
revoke all on function public.closure_send_notices(uuid, text, text, date, date, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.closure_save_facts(uuid) from public, anon, authenticated;

-- Shared validation for the three writers. Returns the caller's organisation.
create or replace function public.closure_assert_admin(
  p_name text, p_start date, p_end date, p_exempt uuid[], p_reason text, p_must_justify boolean)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid := public.current_org_id();
begin
  if auth.uid() is null or not (public.is_org_staff() or public.is_super_admin()) then
    raise exception 'Only an administrator can manage company closures.';
  end if;
  if p_name is null or length(btrim(p_name)) = 0 then
    raise exception 'Give the closure a name.';
  end if;
  if p_start is null or p_end is null then
    raise exception 'A closure needs a start and an end date.';
  end if;
  if p_end < p_start then
    raise exception 'The end date cannot be before the start date.';
  end if;
  if p_end - p_start > 120 then
    raise exception 'A closure can last at most 121 days. Check the dates.';
  end if;
  if p_must_justify and (p_reason is null or length(btrim(p_reason)) = 0) then
    raise exception 'This closure has already started (or covers days that have passed). Changing it rewrites annual leave balances, so a reason is required.';
  end if;
  if exists (
    select 1 from unnest(coalesce(p_exempt, '{}')) as x(id)
    where not exists (
      select 1 from public.profiles p
      where p.id = x.id and p.organization_id = v_org and p.role <> 'super_admin')
  ) then
    raise exception 'Every exempt employee must belong to your organisation.';
  end if;
  return v_org;
end;
$$;

revoke all on function public.closure_assert_admin(text, date, date, uuid[], text, boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 11. The three audited writers
-- ---------------------------------------------------------------------
create or replace function public.create_company_closure(
  p_name text, p_start date, p_end date,
  p_exempt uuid[] default '{}', p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today   date := public.nairobi_today();
  v_org     uuid;
  v_id      uuid;
  v_clash   public.company_closures%rowtype;
  v_after   jsonb;
  v_notices integer;
begin
  v_org := public.closure_assert_admin(p_name, p_start, p_end, p_exempt, p_reason, p_start <= v_today);

  perform pg_advisory_xact_lock(hashtextextended('company_closures:' || v_org::text, 0));

  select * into v_clash from public.company_closures
  where organization_id = v_org and start_date <= p_end and end_date >= p_start
  limit 1;
  if found then
    raise exception 'These dates overlap the closure "%" (% to %). Edit that closure instead.',
      v_clash.name, to_char(v_clash.start_date, 'DD Mon YYYY'), to_char(v_clash.end_date, 'DD Mon YYYY');
  end if;

  insert into public.company_closures (organization_id, name, start_date, end_date, created_by)
  values (v_org, btrim(p_name), p_start, p_end, auth.uid())
  returning id into v_id;

  insert into public.closure_exemptions (closure_id, employee_id, organization_id)
  select v_id, x.id, v_org from (select distinct unnest(coalesce(p_exempt, '{}')) as id) x;

  v_after := public.closure_days_json(v_id);
  v_notices := public.closure_send_notices(v_org, 'created', btrim(p_name), p_start, p_end, '{}'::jsonb, v_after);

  insert into public.audit_log (organization_id, actor_id, action, target_table, target_id, reason, metadata)
  values (v_org, auth.uid(), 'company_closure_created', 'company_closures', v_id, nullif(btrim(coalesce(p_reason, '')), ''),
          jsonb_build_object('name', btrim(p_name), 'start_date', p_start, 'end_date', p_end,
                             'exempt_employees', coalesce(array_length(p_exempt, 1), 0),
                             'employees_charged', (select count(*) from jsonb_object_keys(v_after)),
                             'notified', v_notices));

  return jsonb_build_object('id', v_id, 'employees_charged', (select count(*) from jsonb_object_keys(v_after)),
                            'notified', v_notices) || public.closure_save_facts(v_id);
end;
$$;

create or replace function public.update_company_closure(
  p_closure uuid, p_name text, p_start date, p_end date,
  p_exempt uuid[] default '{}', p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today   date := public.nairobi_today();
  v_old     public.company_closures%rowtype;
  v_org     uuid;
  v_clash   public.company_closures%rowtype;
  v_before  jsonb;
  v_after   jsonb;
  v_old_ex  uuid[];
  v_notices integer;
begin
  select * into v_old from public.company_closures where id = p_closure for update;
  if not found or (v_old.organization_id is distinct from public.current_org_id()) then
    raise exception 'Closure not found.';
  end if;

  v_org := public.closure_assert_admin(p_name, p_start, p_end, p_exempt, p_reason,
                                       v_old.start_date <= v_today or p_start <= v_today);

  perform pg_advisory_xact_lock(hashtextextended('company_closures:' || v_org::text, 0));

  select * into v_clash from public.company_closures
  where organization_id = v_org and id <> p_closure and start_date <= p_end and end_date >= p_start
  limit 1;
  if found then
    raise exception 'These dates overlap the closure "%" (% to %).',
      v_clash.name, to_char(v_clash.start_date, 'DD Mon YYYY'), to_char(v_clash.end_date, 'DD Mon YYYY');
  end if;

  v_before := public.closure_days_json(p_closure);
  select coalesce(array_agg(employee_id order by employee_id), '{}') into v_old_ex
  from public.closure_exemptions where closure_id = p_closure;

  update public.company_closures
  set name = btrim(p_name), start_date = p_start, end_date = p_end
  where id = p_closure;

  delete from public.closure_exemptions where closure_id = p_closure;
  insert into public.closure_exemptions (closure_id, employee_id, organization_id)
  select p_closure, x.id, v_org from (select distinct unnest(coalesce(p_exempt, '{}')) as id) x;

  v_after := public.closure_days_json(p_closure);
  v_notices := public.closure_send_notices(v_org, 'updated', btrim(p_name), p_start, p_end, v_before, v_after);

  insert into public.audit_log (organization_id, actor_id, action, target_table, target_id, reason, metadata)
  values (v_org, auth.uid(), 'company_closure_updated', 'company_closures', p_closure, nullif(btrim(coalesce(p_reason, '')), ''),
          jsonb_build_object(
            'previous', jsonb_build_object('name', v_old.name, 'start_date', v_old.start_date, 'end_date', v_old.end_date,
                                           'exempt_employees', coalesce(array_length(v_old_ex, 1), 0)),
            'name', btrim(p_name), 'start_date', p_start, 'end_date', p_end,
            'exempt_employees', coalesce(array_length(p_exempt, 1), 0),
            'notified', v_notices));

  return jsonb_build_object('id', p_closure, 'employees_charged', (select count(*) from jsonb_object_keys(v_after)),
                            'notified', v_notices) || public.closure_save_facts(p_closure);
end;
$$;

create or replace function public.delete_company_closure(p_closure uuid, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today   date := public.nairobi_today();
  v_old     public.company_closures%rowtype;
  v_org     uuid;
  v_before  jsonb;
  v_notices integer;
begin
  select * into v_old from public.company_closures where id = p_closure for update;
  if not found or (v_old.organization_id is distinct from public.current_org_id()) then
    raise exception 'Closure not found.';
  end if;

  v_org := public.closure_assert_admin(v_old.name, v_old.start_date, v_old.end_date, '{}', p_reason,
                                       v_old.start_date <= v_today);

  v_before := public.closure_days_json(p_closure);

  delete from public.company_closures where id = p_closure; -- exemptions cascade

  v_notices := public.closure_send_notices(v_org, 'deleted', v_old.name, v_old.start_date, v_old.end_date, v_before, '{}'::jsonb);

  insert into public.audit_log (organization_id, actor_id, action, target_table, target_id, reason, metadata)
  values (v_org, auth.uid(), 'company_closure_deleted', 'company_closures', p_closure, nullif(btrim(coalesce(p_reason, '')), ''),
          jsonb_build_object('name', v_old.name, 'start_date', v_old.start_date, 'end_date', v_old.end_date,
                             'employees_charged', (select count(*) from jsonb_object_keys(v_before)),
                             'notified', v_notices));

  return jsonb_build_object('id', p_closure, 'notified', v_notices);
end;
$$;

revoke execute on function public.create_company_closure(text, date, date, uuid[], text) from public, anon;
revoke execute on function public.update_company_closure(uuid, text, date, date, uuid[], text) from public, anon;
revoke execute on function public.delete_company_closure(uuid, text) from public, anon;
grant execute on function public.create_company_closure(text, date, date, uuid[], text) to authenticated;
grant execute on function public.update_company_closure(uuid, text, date, date, uuid[], text) to authenticated;
grant execute on function public.delete_company_closure(uuid, text) to authenticated;
