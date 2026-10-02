-- 0022_bonuses.sql
-- Phase 20 — Bonuses & Additions Ledger (FR-BON-01 .. FR-BON-07)
--
-- A bonus is the mirror image of a deduction: an append-only ledger row that
-- is reversed, never deleted, and always audited. Net pay becomes
--     base salary + bonuses - deductions.
--
-- Deliberate deviations from "same shape as deductions":
--   * Clients have NO insert/update policy on `bonuses`. Every award and every
--     reversal goes through award_bonuses() / reverse_bonus(), which validate,
--     write the row AND its audit_log entry in one transaction. A direct
--     UPDATE could otherwise change an amount or reason silently.
--   * A trigger additionally freezes everything except the reversal columns.
--
-- Awards always land in the current open Africa/Nairobi pay month; a bonus
-- cannot be added to or reversed in a closed period (same message style as
-- the deduction guard from 0021). The close snapshot now carries bonuses.
--
-- Out of scope (confirmed): PAYE / NSSF / SHIF / housing levy. A bonus is a
-- tax-agnostic addition to gross pay.

-- ---------------------------------------------------------------------
-- 1. bonuses
-- ---------------------------------------------------------------------
create table public.bonuses (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id),
  employee_id      uuid not null references public.profiles (id),
  pay_period       text not null check (pay_period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  amount           numeric(12, 2) not null check (amount > 0),
  category         text not null check (category in ('performance', 'holiday', 'overtime', 'commission', 'other')),
  reason           text not null check (length(btrim(reason)) > 0),
  awarded_by       uuid not null references public.profiles (id),
  is_reversed      boolean not null default false,
  reversed_reason  text,
  reversed_by      uuid references public.profiles (id),
  reversed_at      timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check ((is_reversed = false) or (reversed_reason is not null and length(btrim(reversed_reason)) > 0))
);

comment on table public.bonuses is
  'FR-BON-01: append-only bonus ledger, mirrored on deductions. No delete policy and no client write policy: rows are created by award_bonuses() and reversed by reverse_bonus() (both audited). pay_period is the Nairobi YYYY-MM the award landed in.';

create index bonuses_employee_period on public.bonuses (employee_id, pay_period);
create index bonuses_org_period on public.bonuses (organization_id, pay_period);

create trigger bonuses_set_updated_at
  before update on public.bonuses
  for each row execute function public.set_updated_at();

alter table public.bonuses enable row level security;

create policy "bonuses_select"
  on public.bonuses for select to authenticated
  using (
    public.is_super_admin()
    or (organization_id = public.current_org_id() and (employee_id = auth.uid() or public.is_org_staff()))
  );

-- Freeze everything except the reversal columns (belt and braces: there is no
-- client UPDATE policy, but definer code and the service role bypass RLS).
create or replace function public.bonuses_freeze_fields()
returns trigger
language plpgsql
as $$
begin
  if (old.organization_id, old.employee_id, old.pay_period, old.amount, old.category, old.reason, old.awarded_by, old.created_at)
     is distinct from
     (new.organization_id, new.employee_id, new.pay_period, new.amount, new.category, new.reason, new.awarded_by, new.created_at) then
    raise exception 'A bonus cannot be edited — reverse it and award a new one.';
  end if;
  if old.is_reversed and not new.is_reversed then
    raise exception 'A reversed bonus cannot be un-reversed — award a new one.';
  end if;
  if old.is_reversed and (old.reversed_reason, old.reversed_by, old.reversed_at)
     is distinct from (new.reversed_reason, new.reversed_by, new.reversed_at) then
    raise exception 'A bonus can only be reversed once.';
  end if;
  return new;
end;
$$;

create trigger bonuses_freeze_fields
  before update on public.bonuses
  for each row execute function public.bonuses_freeze_fields();

-- Closed-period guard (FR-BON-06) — same rule as deductions.
create or replace function public.guard_bonus_closed_period()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (
    select 1 from public.pay_periods
    where organization_id = new.organization_id and period = new.pay_period and status = 'closed'
  ) then
    raise exception 'Pay period % is closed — reopen it before adding or reversing bonuses in it.', new.pay_period
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger bonuses_guard_closed_period_insert
  before insert on public.bonuses
  for each row execute function public.guard_bonus_closed_period();

create trigger bonuses_guard_closed_period_update
  before update on public.bonuses
  for each row
  when (old.is_reversed is distinct from new.is_reversed)
  execute function public.guard_bonus_closed_period();

-- ---------------------------------------------------------------------
-- 2. award_bonuses — single and multi in one call
-- ---------------------------------------------------------------------
-- p_awards: [{"employee_id": "<uuid>", "amount": 1500.00}, ...] — one entry per
-- person (same or per-person amounts; the app builds the list).
create or replace function public.award_bonuses(p_awards jsonb, p_category text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor   uuid := auth.uid();
  v_org     uuid := public.current_org_id();
  v_period  text := public.pay_period_of(public.nairobi_today());
  v_item    jsonb;
  v_emp     uuid;
  v_amount  numeric;
  v_id      uuid;
  v_ids     uuid[] := '{}';
  v_seen    uuid[] := '{}';
  v_total   numeric := 0;
  v_reason  text := btrim(coalesce(p_reason, ''));
begin
  if v_actor is null or not public.is_org_staff() then
    raise exception 'Only an administrator can award bonuses.';
  end if;
  if v_reason = '' then
    raise exception 'A reason is required — it is printed on the payslip.';
  end if;
  if p_category is null or p_category not in ('performance', 'holiday', 'overtime', 'commission', 'other') then
    raise exception 'Invalid bonus category.';
  end if;
  if p_awards is null or jsonb_typeof(p_awards) <> 'array' or jsonb_array_length(p_awards) = 0 then
    raise exception 'Choose at least one employee.';
  end if;
  if jsonb_array_length(p_awards) > 200 then
    raise exception 'At most 200 employees can be awarded at once.';
  end if;

  for v_item in select * from jsonb_array_elements(p_awards) loop
    begin
      v_emp := (v_item->>'employee_id')::uuid;
      v_amount := round((v_item->>'amount')::numeric, 2);
    exception when others then
      raise exception 'Each award needs a valid employee and amount.';
    end;
    if v_emp is null or v_amount is null or v_amount <= 0 then
      raise exception 'Each award needs a valid employee and a positive amount.';
    end if;
    if v_amount > 99999999 then
      raise exception 'Amount is too large.';
    end if;
    if v_emp = any (v_seen) then
      raise exception 'The same employee appears more than once.';
    end if;
    v_seen := v_seen || v_emp;

    if not exists (
      select 1 from public.profiles
      where id = v_emp and organization_id = v_org and role = 'employee' and status = 'active'
    ) then
      raise exception 'Bonuses can only be awarded to active employees in your organization.';
    end if;

    insert into public.bonuses (organization_id, employee_id, pay_period, amount, category, reason, awarded_by)
    values (v_org, v_emp, v_period, v_amount, p_category, v_reason, v_actor)
    returning id into v_id;

    insert into public.audit_log (organization_id, actor_id, action, target_table, target_id, reason, metadata)
    values (v_org, v_actor, 'bonus_awarded', 'bonuses', v_id, v_reason,
            jsonb_build_object('employee_id', v_emp, 'amount', v_amount, 'category', p_category, 'pay_period', v_period));

    v_ids := v_ids || v_id;
    v_total := v_total + v_amount;
  end loop;

  return jsonb_build_object('count', cardinality(v_ids), 'total', v_total, 'pay_period', v_period, 'bonus_ids', to_jsonb(v_ids));
end;
$$;

-- ---------------------------------------------------------------------
-- 3. reverse_bonus
-- ---------------------------------------------------------------------
create or replace function public.reverse_bonus(p_bonus_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor  uuid := auth.uid();
  v_org    uuid := public.current_org_id();
  v_row    public.bonuses%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if v_actor is null or not public.is_org_staff() then
    raise exception 'Only an administrator can reverse a bonus.';
  end if;
  if v_reason = '' then
    raise exception 'A reason is required to reverse a bonus.';
  end if;

  select * into v_row from public.bonuses where id = p_bonus_id and organization_id = v_org for update;
  if not found then
    raise exception 'Bonus not found.';
  end if;
  if v_row.is_reversed then
    raise exception 'This bonus was already reversed.';
  end if;

  update public.bonuses
  set is_reversed = true, reversed_reason = v_reason, reversed_by = v_actor, reversed_at = now()
  where id = p_bonus_id;

  insert into public.audit_log (organization_id, actor_id, action, target_table, target_id, reason, metadata)
  values (v_org, v_actor, 'bonus_reversed', 'bonuses', p_bonus_id, v_reason,
          jsonb_build_object('employee_id', v_row.employee_id, 'amount', v_row.amount, 'pay_period', v_row.pay_period));
end;
$$;

grant execute on function public.award_bonuses(jsonb, text, text) to authenticated;
grant execute on function public.reverse_bonus(uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- 4. Snapshot carries bonuses (FR-BON-05 + Phase 19 immutability)
-- ---------------------------------------------------------------------
alter table public.pay_period_entries
  add column total_bonuses numeric(12, 2) not null default 0,
  add column bonus_count   integer        not null default 0,
  add column bonus_lines   jsonb          not null default '[]'::jsonb;

comment on column public.pay_period_entries.total_bonuses is
  'Phase 20: sum of non-reversed bonuses in the period. net_pay = base_salary + total_bonuses - total_deductions.';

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
  v_bonuses numeric;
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
    (pay_period_id, organization_id, employee_id, period, base_salary,
     total_deductions, deduction_count, lines,
     total_bonuses, bonus_count, bonus_lines, net_pay)
  select
    v_row.id, v_org, e.id, p_period, e.base_salary,
    coalesce(d.total, 0), coalesce(d.n, 0), coalesce(d.lines, '[]'::jsonb),
    coalesce(b.total, 0), coalesce(b.n, 0), coalesce(b.lines, '[]'::jsonb),
    case when e.base_salary is null then null
         else e.base_salary + coalesce(b.total, 0) - coalesce(d.total, 0) end
  from public.profiles e
  left join lateral (
    select sum(x.amount) as total, count(*)::integer as n,
           jsonb_agg(jsonb_build_object(
             'id', x.id, 'work_date', x.work_date, 'type', x.deduction_type,
             'amount', x.amount, 'reason', x.adjustment_reason,
             'hours_late', x.hours_late) order by x.work_date, x.created_at) as lines
    from public.deductions x
    where x.employee_id = e.id and x.is_reversed = false
      and x.work_date between v_start and v_end
  ) d on true
  left join lateral (
    select sum(y.amount) as total, count(*)::integer as n,
           jsonb_agg(jsonb_build_object(
             'id', y.id, 'category', y.category, 'reason', y.reason,
             'amount', y.amount, 'awarded_at', y.created_at) order by y.created_at) as lines
    from public.bonuses y
    where y.employee_id = e.id and y.is_reversed = false and y.pay_period = p_period
  ) b on true
  where e.organization_id = v_org and e.role = 'employee'
    and (e.base_salary is not null or d.n > 0 or b.n > 0)
  on conflict (pay_period_id, employee_id) do nothing;

  select count(*), coalesce(sum(total_deductions), 0), coalesce(sum(total_bonuses), 0)
  into v_count, v_total, v_bonuses
  from public.pay_period_entries where pay_period_id = v_row.id;

  update public.pay_periods
  set status = 'closed', closed_at = now(), closed_by = v_actor
  where id = v_row.id;

  insert into public.audit_log (organization_id, actor_id, action, target_table, target_id, metadata)
  values (v_org, v_actor, 'pay_period_closed', 'pay_periods', v_row.id,
          jsonb_build_object('period', p_period, 'employees', v_count,
                             'total_deductions', v_total, 'total_bonuses', v_bonuses));

  return jsonb_build_object('period', p_period, 'employees', v_count,
                            'total_deductions', v_total, 'total_bonuses', v_bonuses);
end;
$$;
