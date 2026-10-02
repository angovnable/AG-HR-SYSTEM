-- 0021_pay_periods.sql
-- Phase 19 — Pay Periods & Monthly Cycle (FR-PRD-01 .. FR-PRD-06)
--
-- Until now "the month" was only a date range a page computed on the fly, so
-- nothing stopped a deduction being added to, or reversed in, a month whose
-- payroll had already been paid. This migration makes the month an explicit,
-- auditable object:
--
--   pay_periods         one row per organization per Africa/Nairobi month,
--                       status open | closed
--   pay_period_entries  the immutable per-employee snapshot written when a
--                       period is closed (what the payslip shows afterwards)
--
-- Rules enforced here, in the database (not just in the UI):
--   * Closing is admin-only, audited, and only allowed once the month has
--     ended in Nairobi AND the last day has been through run_day_close
--     (03:15 EAT) — see pay_period_close_allowed_at().
--   * A closed period rejects new deductions, bonuses (manual rows) and
--     reversals. For a USER action that is a clear error. For a SYSTEM insert
--     (auth.uid() is null: run_day_close / cron) the row is skipped instead of
--     raising — raising would abort the whole day-close for every employee —
--     and the organization's admins get a 'pay_period_blocked' notification.
--   * Reopening needs a reason, is audited, and discards the snapshot (the
--     totals are kept in the audit entry).
--   * ensure_pay_periods() opens the current month for every organization; it
--     is called by pg_cron (supabase/cron-setup.sql) and is idempotent.
--
-- Salary changes are NOT pro-rated: a closed period's snapshot keeps the base
-- salary it was closed with; an open period uses the live salary.

-- ---------------------------------------------------------------------
-- 1. Nairobi month helpers — the single definition of "which month"
-- ---------------------------------------------------------------------
create or replace function public.nairobi_today()
returns date
language sql
stable
as $$
  select (now() at time zone 'Africa/Nairobi')::date;
$$;

-- 'YYYY-MM' of a date. Pure; the app mirrors it in src/lib/payroll/period.ts.
create or replace function public.pay_period_of(p_date date)
returns text
language sql
immutable
as $$
  select to_char(p_date, 'YYYY-MM');
$$;

-- The moment from which a period may be closed: 04:00 Nairobi on the day
-- after the month's last day (run_day_close runs 03:15 EAT, so the final
-- day's deductions are in by then).
create or replace function public.pay_period_close_allowed_at(p_end_date date)
returns timestamptz
language sql
immutable
as $$
  select ((p_end_date + 1)::timestamp + interval '4 hours') at time zone 'Africa/Nairobi';
$$;

-- ---------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------
create table public.pay_periods (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id),
  period           text not null check (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  start_date       date not null,
  end_date         date not null,
  status           text not null default 'open' check (status in ('open', 'closed')),
  closed_at        timestamptz,
  closed_by        uuid references public.profiles (id),
  reopened_at      timestamptz,
  reopened_by      uuid references public.profiles (id),
  reopen_reason    text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (organization_id, period),
  check (end_date >= start_date),
  check ((status = 'closed') = (closed_at is not null))
);

comment on table public.pay_periods is
  'FR-PRD-01: one row per organization per Africa/Nairobi calendar month. Written only by ensure_pay_periods(), close_pay_period() and reopen_pay_period(); clients have no write policy.';

create trigger pay_periods_set_updated_at
  before update on public.pay_periods
  for each row execute function public.set_updated_at();

create table public.pay_period_entries (
  id                uuid primary key default gen_random_uuid(),
  pay_period_id     uuid not null references public.pay_periods (id) on delete cascade,
  organization_id   uuid not null references public.organizations (id),
  employee_id       uuid not null references public.profiles (id),
  -- Denormalized from pay_periods so an employee (who cannot read pay_periods)
  -- can still look up their own closed month by 'YYYY-MM'.
  period            text not null,
  base_salary       numeric(12, 2),
  total_deductions  numeric(12, 2) not null default 0,
  net_pay           numeric(12, 2),
  deduction_count   integer not null default 0,
  lines             jsonb not null default '[]'::jsonb,
  created_at        timestamptz not null default now(),
  unique (pay_period_id, employee_id)
);

comment on table public.pay_period_entries is
  'FR-PRD-04: immutable per-employee snapshot written by close_pay_period(). Closed-period payslips, the payroll page and the CSV export read these rows instead of recomputing from live data. lines = the non-reversed deductions that made up the total.';

create index pay_period_entries_employee on public.pay_period_entries (employee_id, period);

alter table public.pay_periods enable row level security;
alter table public.pay_period_entries enable row level security;

create policy "pay_periods_select"
  on public.pay_periods for select to authenticated
  using (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));

-- Employees may know whether a period is closed (the payslip page shows it)
-- but the staff-only policy above is the only one on the table; they read
-- their own entry instead, which carries everything they need.
create policy "pay_period_entries_select"
  on public.pay_period_entries for select to authenticated
  using (
    public.is_super_admin()
    or (organization_id = public.current_org_id() and (employee_id = auth.uid() or public.is_org_staff()))
  );

-- ---------------------------------------------------------------------
-- 3. Notification type
-- ---------------------------------------------------------------------
alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type in (
    'deduction_applied', 'leave_reviewed', 'leave_pending', 'day_close_summary',
    'document_expiring', 'contract_expiring', 'new_message', 'pay_period_blocked'
  ));

-- ---------------------------------------------------------------------
-- 4. ensure_pay_periods — cron entry point, idempotent
-- ---------------------------------------------------------------------
create or replace function public.ensure_pay_periods()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today date := public.nairobi_today();
  v_start date := (v_today - (extract(day from v_today)::integer - 1));
  v_end   date := (v_start + interval '1 month - 1 day')::date;
  v_count integer;
begin
  insert into public.pay_periods (organization_id, period, start_date, end_date)
  select o.id, public.pay_period_of(v_today), v_start, v_end
  from public.organizations o
  on conflict (organization_id, period) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke execute on function public.ensure_pay_periods() from public, anon, authenticated;

-- New organizations get their current period immediately.
create or replace function public.handle_new_organization_period()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today date := public.nairobi_today();
begin
  insert into public.pay_periods (organization_id, period, start_date, end_date)
  values (
    new.id, public.pay_period_of(v_today),
    v_today - (extract(day from v_today)::integer - 1),
    ((v_today - (extract(day from v_today)::integer - 1)) + interval '1 month - 1 day')::date
  )
  on conflict (organization_id, period) do nothing;
  return new;
end;
$$;

create trigger organizations_create_pay_period
  after insert on public.organizations
  for each row execute function public.handle_new_organization_period();

-- Backfill: current month for every existing organization.
select public.ensure_pay_periods();

-- ---------------------------------------------------------------------
-- 5. Guards on deductions — FR-PRD-03
-- ---------------------------------------------------------------------
create or replace function public.guard_deduction_insert_closed_period()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_period text := public.pay_period_of(new.work_date);
  v_closed boolean;
begin
  select (status = 'closed') into v_closed
  from public.pay_periods
  where organization_id = new.organization_id and period = v_period;

  if not coalesce(v_closed, false) then
    return new;
  end if;

  if auth.uid() is not null then
    raise exception 'Pay period % is closed — reopen it before adding deductions or adjustments to it.', v_period
      using errcode = 'P0001';
  end if;

  -- System insert (run_day_close / cron): skip the row, tell the admins.
  insert into public.notifications (organization_id, profile_id, type, title, body, link)
  select new.organization_id, p.id, 'pay_period_blocked',
         'A deduction was skipped — pay period closed',
         'A ' || new.deduction_type || ' deduction for ' || new.work_date
           || ' was not recorded because pay period ' || v_period
           || ' is closed. Reopen the period if it should be applied.',
         '/admin/payroll?month=' || v_period
  from public.profiles p
  where p.organization_id = new.organization_id
    and p.role in ('org_admin', 'hr_admin')
    and p.status = 'active'
    and not exists (
      select 1 from public.notifications n
      where n.profile_id = p.id and n.type = 'pay_period_blocked'
        and n.link = '/admin/payroll?month=' || v_period
        and n.created_at > now() - interval '1 day'
    );
  return null;
end;
$$;

create trigger deductions_guard_closed_period_insert
  before insert on public.deductions
  for each row execute function public.guard_deduction_insert_closed_period();

create or replace function public.guard_deduction_update_closed_period()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_period text;
begin
  -- Check both the old and the new month (a work_date edit could move a row
  -- into or out of a closed period).
  for v_period in
    select distinct x from unnest(array[public.pay_period_of(old.work_date), public.pay_period_of(new.work_date)]) x
  loop
    if exists (
      select 1 from public.pay_periods
      where organization_id = old.organization_id and period = v_period and status = 'closed'
    ) then
      raise exception 'Pay period % is closed — reopen it before changing or reversing its deductions.', v_period
        using errcode = 'P0001';
    end if;
  end loop;
  return new;
end;
$$;

create trigger deductions_guard_closed_period_update
  before update on public.deductions
  for each row
  when (
    old.is_reversed is distinct from new.is_reversed
    or old.amount is distinct from new.amount
    or old.work_date is distinct from new.work_date
    or old.employee_id is distinct from new.employee_id
    or old.deduction_type is distinct from new.deduction_type
  )
  execute function public.guard_deduction_update_closed_period();

-- ---------------------------------------------------------------------
-- 6. close_pay_period / reopen_pay_period — FR-PRD-02, FR-PRD-05
-- ---------------------------------------------------------------------
create or replace function public.close_pay_period(p_period text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org     uuid := public.current_org_id();
  v_actor   uuid := auth.uid();
  v_row     public.pay_periods%rowtype;
  v_start   date;
  v_end     date;
  v_count   integer;
  v_total   numeric;
begin
  if v_actor is null or not (public.is_org_staff() or public.is_super_admin()) then
    raise exception 'Only an administrator can close a pay period.';
  end if;
  if p_period is null or p_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    raise exception 'Invalid pay period "%".', p_period;
  end if;

  v_start := (p_period || '-01')::date;
  v_end   := (v_start + interval '1 month - 1 day')::date;

  insert into public.pay_periods (organization_id, period, start_date, end_date)
  values (v_org, p_period, v_start, v_end)
  on conflict (organization_id, period) do nothing;

  select * into v_row from public.pay_periods
  where organization_id = v_org and period = p_period
  for update;

  if v_row.status = 'closed' then
    raise exception 'Pay period % is already closed.', p_period;
  end if;
  if now() < public.pay_period_close_allowed_at(v_end) then
    raise exception 'Pay period % can only be closed after the month has ended and the last day-close has run (from 04:00 EAT on %).',
      p_period, v_end + 1;
  end if;

  insert into public.pay_period_entries
    (pay_period_id, organization_id, employee_id, period, base_salary, total_deductions, net_pay, deduction_count, lines)
  select
    v_row.id, v_org, e.id, p_period, e.base_salary,
    coalesce(d.total, 0),
    case when e.base_salary is null then null else e.base_salary - coalesce(d.total, 0) end,
    coalesce(d.n, 0),
    coalesce(d.lines, '[]'::jsonb)
  from public.profiles e
  left join lateral (
    select sum(x.amount) as total, count(*)::integer as n,
           jsonb_agg(jsonb_build_object(
             'id', x.id, 'work_date', x.work_date, 'type', x.deduction_type,
             'amount', x.amount, 'reason', x.adjustment_reason) order by x.work_date, x.created_at) as lines
    from public.deductions x
    where x.employee_id = e.id and x.is_reversed = false
      and x.work_date between v_start and v_end
  ) d on true
  where e.organization_id = v_org and e.role = 'employee'
    and (e.base_salary is not null or d.n > 0)
  on conflict (pay_period_id, employee_id) do nothing;

  select count(*), coalesce(sum(total_deductions), 0) into v_count, v_total
  from public.pay_period_entries where pay_period_id = v_row.id;

  update public.pay_periods
  set status = 'closed', closed_at = now(), closed_by = v_actor
  where id = v_row.id;

  insert into public.audit_log (organization_id, actor_id, action, target_table, target_id, metadata)
  values (v_org, v_actor, 'pay_period_closed', 'pay_periods', v_row.id,
          jsonb_build_object('period', p_period, 'employees', v_count, 'total_deductions', v_total));

  return jsonb_build_object('period', p_period, 'employees', v_count, 'total_deductions', v_total);
end;
$$;

create or replace function public.reopen_pay_period(p_period text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org    uuid := public.current_org_id();
  v_actor  uuid := auth.uid();
  v_row    public.pay_periods%rowtype;
  v_count  integer;
  v_total  numeric;
begin
  if v_actor is null or not (public.is_org_staff() or public.is_super_admin()) then
    raise exception 'Only an administrator can reopen a pay period.';
  end if;
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'A reason is required to reopen a pay period.';
  end if;

  select * into v_row from public.pay_periods
  where organization_id = v_org and period = p_period
  for update;

  if not found then
    raise exception 'Pay period % does not exist.', p_period;
  end if;
  if v_row.status <> 'closed' then
    raise exception 'Pay period % is not closed.', p_period;
  end if;

  select count(*), coalesce(sum(total_deductions), 0) into v_count, v_total
  from public.pay_period_entries where pay_period_id = v_row.id;

  delete from public.pay_period_entries where pay_period_id = v_row.id;

  update public.pay_periods
  set status = 'open', closed_at = null, closed_by = null,
      reopened_at = now(), reopened_by = v_actor, reopen_reason = btrim(p_reason)
  where id = v_row.id;

  insert into public.audit_log (organization_id, actor_id, action, target_table, target_id, reason, metadata)
  values (v_org, v_actor, 'pay_period_reopened', 'pay_periods', v_row.id, btrim(p_reason),
          jsonb_build_object('period', p_period, 'discarded_employees', v_count, 'discarded_total_deductions', v_total));

  return jsonb_build_object('period', p_period, 'discarded_employees', v_count);
end;
$$;

grant execute on function public.close_pay_period(text) to authenticated;
grant execute on function public.reopen_pay_period(text, text) to authenticated;
