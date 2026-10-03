-- 0025_bulk_payslip_runs.sql
-- Phase 24 — Bulk Payslip Generation, Hardened (FR-BLK-01 .. FR-BLK-06)
--
-- Bulk generation is now driven from the browser in small chunks (no queue or
-- worker exists in this stack). This migration adds the three server-side
-- pieces that make that safe:
--
--   1. payslip_batch_runs  — one row per run. A PARTIAL UNIQUE INDEX allows at
--      most ONE 'running' row per (organisation, period): the per-period lock
--      that stops two admins double-rendering the same month (FR-BLK-06).
--      The lock carries a heartbeat; a run whose heartbeat is older than two
--      minutes (closed tab, crashed browser) is treated as abandoned and can
--      be taken over, so a dead run never blocks the month forever.
--   2. start / touch / finish functions — the only way to change the table
--      (clients have no write policy). finish writes the audit_log entry with
--      the period and counts, scoped to the admin's own organisation.
--   3. notify_payslips_ready() — employees are told "Your {Month} payslip is
--      ready" through the same server-side notification pattern as 0023 (there
--      is no client insert policy on `notifications`). It is idempotent: an
--      employee is notified once per closing of the month, however many times
--      the batch is re-run or forced.
--
-- Provisional ("open month") runs store nothing and notify nobody; they are a
-- render check only (see src/lib/payroll/payslip-batch.ts).

-- ---------------------------------------------------------------------
-- 1. Notification type
-- ---------------------------------------------------------------------
alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type in (
    'deduction_applied', 'leave_reviewed', 'leave_pending', 'day_close_summary',
    'document_expiring', 'contract_expiring', 'new_message', 'pay_period_blocked',
    'bonus_awarded', 'bonus_reversed', 'deduction_reversed', 'pay_summary',
    'payslip_ready'
  ));

-- ---------------------------------------------------------------------
-- 2. Runs / lock table
-- ---------------------------------------------------------------------
create table public.payslip_batch_runs (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id),
  period           text not null check (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  mode             text not null check (mode in ('final', 'provisional')),
  force            boolean not null default false,
  status           text not null default 'running'
                   check (status in ('running', 'completed', 'cancelled', 'failed')),
  started_by       uuid not null references public.profiles (id),
  started_at       timestamptz not null default now(),
  heartbeat_at     timestamptz not null default now(),
  finished_at      timestamptz,
  generated_count  integer not null default 0 check (generated_count >= 0),
  skipped_count    integer not null default 0 check (skipped_count >= 0),
  failed_count     integer not null default 0 check (failed_count >= 0),
  check ((status = 'running') = (finished_at is null))
);

comment on table public.payslip_batch_runs is
  'FR-BLK-06: per-period lock + history for bulk payslip generation. At most one running row per (organization, period). Written only by start/touch/finish_payslip_batch(); clients have no write policy.';

create unique index payslip_batch_runs_one_running
  on public.payslip_batch_runs (organization_id, period)
  where status = 'running';

create index payslip_batch_runs_org_period on public.payslip_batch_runs (organization_id, period, started_at desc);

alter table public.payslip_batch_runs enable row level security;

create policy "payslip_batch_runs_select"
  on public.payslip_batch_runs for select to authenticated
  using (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));

-- ---------------------------------------------------------------------
-- 3. start_payslip_batch — take the per-period lock
-- ---------------------------------------------------------------------
create or replace function public.start_payslip_batch(p_period text, p_mode text, p_force boolean default false)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org     uuid := public.current_org_id();
  v_actor   uuid := auth.uid();
  v_status  text;
  v_id      uuid;
  v_holder  text;
begin
  if v_actor is null or not (public.is_org_staff() or public.is_super_admin()) then
    raise exception 'Only an administrator can generate payslips.';
  end if;
  if p_period is null or p_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    raise exception 'Invalid pay period "%".', p_period;
  end if;
  if p_mode not in ('final', 'provisional') then
    raise exception 'Invalid mode "%".', p_mode;
  end if;

  select status into v_status from public.pay_periods
  where organization_id = v_org and period = p_period;

  if p_mode = 'final' and v_status is distinct from 'closed' then
    raise exception 'Pay period % is not closed. Close it first, or run a provisional check instead.', p_period;
  end if;
  if p_mode = 'provisional' and v_status = 'closed' then
    raise exception 'Pay period % is closed — generate its final payslips instead.', p_period;
  end if;
  if p_force and p_mode <> 'final' then
    raise exception 'Regeneration only applies to a closed period.';
  end if;

  -- A run whose browser went away stops heart-beating; free its lock.
  update public.payslip_batch_runs
  set status = 'failed', finished_at = now()
  where organization_id = v_org and period = p_period
    and status = 'running' and heartbeat_at < now() - interval '2 minutes';

  begin
    insert into public.payslip_batch_runs (organization_id, period, mode, force, started_by)
    values (v_org, p_period, p_mode, coalesce(p_force, false), v_actor)
    returning id into v_id;
  exception when unique_violation then
    select coalesce(p.full_name, 'another administrator') into v_holder
    from public.payslip_batch_runs r
    left join public.profiles p on p.id = r.started_by
    where r.organization_id = v_org and r.period = p_period and r.status = 'running';
    raise exception 'A payslip run for % is already in progress (started by %). Wait for it to finish, or try again in a couple of minutes if it was interrupted.',
      p_period, coalesce(v_holder, 'another administrator');
  end;

  return v_id;
end;
$$;

-- ---------------------------------------------------------------------
-- 4. touch_payslip_batch — heartbeat + additive counts
-- ---------------------------------------------------------------------
create or replace function public.touch_payslip_batch(
  p_run uuid, p_generated integer, p_skipped integer, p_failed integer)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid := public.current_org_id();
begin
  if auth.uid() is null or not (public.is_org_staff() or public.is_super_admin()) then
    raise exception 'Only an administrator can generate payslips.';
  end if;

  update public.payslip_batch_runs
  set heartbeat_at    = now(),
      generated_count = generated_count + greatest(coalesce(p_generated, 0), 0),
      skipped_count   = skipped_count   + greatest(coalesce(p_skipped, 0), 0),
      failed_count    = failed_count    + greatest(coalesce(p_failed, 0), 0)
  where id = p_run and organization_id = v_org and status = 'running';

  if not found then
    raise exception 'This payslip run is no longer in progress (it may have been taken over). Start a new run.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 5. finish_payslip_batch — release the lock + audit
-- ---------------------------------------------------------------------
create or replace function public.finish_payslip_batch(p_run uuid, p_status text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org   uuid := public.current_org_id();
  v_actor uuid := auth.uid();
  v_row   public.payslip_batch_runs%rowtype;
begin
  if v_actor is null or not (public.is_org_staff() or public.is_super_admin()) then
    raise exception 'Only an administrator can generate payslips.';
  end if;
  if p_status not in ('completed', 'cancelled', 'failed') then
    raise exception 'Invalid status "%".', p_status;
  end if;

  update public.payslip_batch_runs
  set status = p_status, finished_at = now(), heartbeat_at = now()
  where id = p_run and organization_id = v_org and status = 'running'
  returning * into v_row;

  if not found then
    -- Already finished (or taken over): report what is recorded, write nothing twice.
    select * into v_row from public.payslip_batch_runs where id = p_run and organization_id = v_org;
    if not found then
      raise exception 'Payslip run not found.';
    end if;
    return jsonb_build_object('status', v_row.status, 'generated', v_row.generated_count,
                              'skipped', v_row.skipped_count, 'failed', v_row.failed_count);
  end if;

  insert into public.audit_log (organization_id, actor_id, action, target_table, target_id, metadata)
  values (v_org, v_actor, 'payslips_bulk_generated', 'payslip_batch_runs', v_org,
          jsonb_build_object('run_id', v_row.id, 'period', v_row.period, 'mode', v_row.mode,
                             'force', v_row.force, 'status', v_row.status,
                             'generated', v_row.generated_count, 'skipped', v_row.skipped_count,
                             'failed', v_row.failed_count));

  return jsonb_build_object('status', v_row.status, 'generated', v_row.generated_count,
                            'skipped', v_row.skipped_count, 'failed', v_row.failed_count);
end;
$$;

-- ---------------------------------------------------------------------
-- 6. notify_payslips_ready — "Your {Month} payslip is ready"
-- ---------------------------------------------------------------------
create or replace function public.notify_payslips_ready(p_run uuid, p_period text, p_employee_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org   uuid := public.current_org_id();
  v_mode  text;
  v_count integer;
  v_link  text := '/me/payslip?month=' || p_period;
begin
  if auth.uid() is null or not (public.is_org_staff() or public.is_super_admin()) then
    raise exception 'Only an administrator can generate payslips.';
  end if;
  if p_employee_ids is null or coalesce(cardinality(p_employee_ids), 0) = 0 then
    return 0;
  end if;
  if cardinality(p_employee_ids) > 50 then
    raise exception 'At most 50 employees can be notified at once.';
  end if;

  select mode into v_mode from public.payslip_batch_runs
  where id = p_run and organization_id = v_org and status = 'running' and period = p_period;
  if v_mode is distinct from 'final' then
    raise exception 'Employees are only notified from a running final payslip run.';
  end if;

  with ins as (
    insert into public.notifications (organization_id, profile_id, type, title, body, link)
    select e.organization_id, e.employee_id, 'payslip_ready', 'Payslip ready',
           format('Your %s payslip is ready to download.',
                  to_char(to_date(p_period || '-01', 'YYYY-MM-DD'), 'FMMonth YYYY')),
           v_link
    from public.pay_period_entries e
    where e.organization_id = v_org
      and e.period = p_period
      and e.employee_id = any (p_employee_ids)
      -- Once per closing: re-runs and forced regenerations stay quiet, but a
      -- month that was reopened and closed again (new snapshot) re-notifies.
      and not exists (
        select 1 from public.notifications n
        where n.profile_id = e.employee_id
          and n.type = 'payslip_ready'
          and n.link = v_link
          and n.created_at >= e.created_at
      )
    returning 1
  )
  select count(*) into v_count from ins;

  return v_count;
exception when others then
  -- A notification must never fail a payslip run.
  raise warning 'notify_payslips_ready failed for run %: %', p_run, sqlerrm;
  return 0;
end;
$$;

revoke execute on function public.start_payslip_batch(text, text, boolean) from public, anon;
revoke execute on function public.touch_payslip_batch(uuid, integer, integer, integer) from public, anon;
revoke execute on function public.finish_payslip_batch(uuid, text) from public, anon;
revoke execute on function public.notify_payslips_ready(uuid, text, uuid[]) from public, anon;
grant execute on function public.start_payslip_batch(text, text, boolean) to authenticated;
grant execute on function public.touch_payslip_batch(uuid, integer, integer, integer) to authenticated;
grant execute on function public.finish_payslip_batch(uuid, text) to authenticated;
grant execute on function public.notify_payslips_ready(uuid, text, uuid[]) to authenticated;
