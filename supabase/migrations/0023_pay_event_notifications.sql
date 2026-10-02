-- 0023_pay_event_notifications.sql
-- Phase 21 — Pay-Event Notifications & "This month" summary (FR-NTF-01 .. FR-NTF-06)
--
-- Employees are now told about every pay-affecting event, server-side, through
-- the same SECURITY DEFINER trigger pattern as 0006 (clients still cannot
-- forge a notification — there is no insert policy on `notifications`):
--
--   bonus_awarded       AFTER INSERT on bonuses
--   bonus_reversed      AFTER UPDATE on bonuses   (is_reversed false -> true)
--   deduction_reversed  AFTER UPDATE on deductions (is_reversed false -> true)
--   deduction_applied   re-defined: no more "KES 0 deducted", and the wording
--                       now carries a human reason (hours late, manual reason)
--   pay_summary         AFTER UPDATE on pay_periods (open -> closed): one
--                       summary per employee with a snapshot row
--
-- Why a trigger on pay_periods for the summary instead of editing
-- close_pay_period() again: that function was already replaced in 0022, and
-- the trigger fires inside the same transaction right after the snapshot rows
-- are written, so there is exactly one place that owns "what the month
-- closed at" and no third copy of the function to keep in sync.
--
-- Failure policy: a notification must never block a pay write, so every
-- trigger body swallows its own errors with a WARNING (same policy as
-- notify_on_message_insert in 0018).
--
-- Realtime: `notifications` has been in the supabase_realtime publication
-- since 0006 (re-verified in 0018), so nothing to add here. The app refreshes
-- the "This month" card when one of these notifications arrives.
--
-- Day-close noise: run_day_close() writes at most one late OR absent row per
-- employee per day, so at most one deduction notification per employee per
-- day. That is accepted as-is (no batching).
--
-- Optional mid-month summary (guide: "confirm") is NOT included.

-- ---------------------------------------------------------------------
-- 1. Notification types
-- ---------------------------------------------------------------------
alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type in (
    'deduction_applied', 'leave_reviewed', 'leave_pending', 'day_close_summary',
    'document_expiring', 'contract_expiring', 'new_message', 'pay_period_blocked',
    'bonus_awarded', 'bonus_reversed', 'deduction_reversed', 'pay_summary'
  ));

-- ---------------------------------------------------------------------
-- 2. Formatting helpers (pure)
-- ---------------------------------------------------------------------
-- 'KES 1,500.00' — the one money format used in every pay notification.
create or replace function public.format_kes(p_amount numeric)
returns text
language sql
immutable
as $$
  select 'KES ' || to_char(coalesce(p_amount, 0), 'FM999,999,999,990.00');
$$;

-- Short single-line version of free text for a notification body.
create or replace function public.notification_snippet(p_text text, p_max integer default 80)
returns text
language sql
immutable
as $$
  select case
    when p_text is null then ''
    when length(btrim(p_text)) <= p_max then btrim(p_text)
    else left(btrim(p_text), p_max - 1) || '…'
  end;
$$;

-- ---------------------------------------------------------------------
-- 3. Deductions — applied (zero-amount fix + better wording)
-- ---------------------------------------------------------------------
create or replace function public.notify_on_deduction_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_date text := to_char(new.work_date, 'DD Mon YYYY');
  v_title text := 'Deduction applied';
  v_body text;
begin
  -- A late arrival under one hour legitimately has amount = 0 (FR-PAY-02
  -- worked examples). There is nothing to tell the employee about.
  if coalesce(new.amount, 0) <= 0 then
    return new;
  end if;

  v_body := case new.deduction_type
    when 'late' then
      format('%s deducted for arriving %s late on %s.',
        public.format_kes(new.amount),
        case when new.hours_late is null then 'late'
             when new.hours_late = 1 then '1 hour'
             else new.hours_late || ' hours' end,
        v_date)
    when 'absent' then
      format('%s deducted for being absent on %s.', public.format_kes(new.amount), v_date)
    else
      format('%s deducted on %s%s.', public.format_kes(new.amount), v_date,
        case when coalesce(btrim(new.adjustment_reason), '') = '' then ''
             else ': ' || public.notification_snippet(new.adjustment_reason) end)
  end;

  insert into public.notifications (organization_id, profile_id, type, title, body, link)
  values (
    new.organization_id,
    new.employee_id,
    'deduction_applied',
    v_title,
    v_body,
    '/me/payslip?month=' || public.pay_period_of(new.work_date)
  );
  return new;
exception when others then
  raise warning 'notify_on_deduction_insert failed for deduction %: %', new.id, sqlerrm;
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- 4. Deductions — reversed
-- ---------------------------------------------------------------------
create or replace function public.notify_on_deduction_reversed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Reversing a zero-amount row changes nothing the employee can see.
  if coalesce(new.amount, 0) <= 0 then
    return new;
  end if;

  insert into public.notifications (organization_id, profile_id, type, title, body, link)
  values (
    new.organization_id,
    new.employee_id,
    'deduction_reversed',
    'Deduction reversed',
    format('The %s %s deduction for %s was reversed%s.',
      public.format_kes(new.amount),
      new.deduction_type,
      to_char(new.work_date, 'DD Mon YYYY'),
      case when coalesce(btrim(new.reversed_reason), '') = '' then ''
           else ': ' || public.notification_snippet(new.reversed_reason) end),
    '/me/payslip?month=' || public.pay_period_of(new.work_date)
  );
  return new;
exception when others then
  raise warning 'notify_on_deduction_reversed failed for deduction %: %', new.id, sqlerrm;
  return new;
end;
$$;

drop trigger if exists deductions_notify_on_reversed on public.deductions;
create trigger deductions_notify_on_reversed
  after update on public.deductions
  for each row
  when (old.is_reversed = false and new.is_reversed = true)
  execute function public.notify_on_deduction_reversed();

-- ---------------------------------------------------------------------
-- 5. Bonuses — awarded / reversed
-- ---------------------------------------------------------------------
create or replace function public.notify_on_bonus_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.notifications (organization_id, profile_id, type, title, body, link)
  values (
    new.organization_id,
    new.employee_id,
    'bonus_awarded',
    'Bonus awarded',
    format('%s bonus awarded: %s.', public.format_kes(new.amount), public.notification_snippet(new.reason)),
    '/me/payslip?month=' || new.pay_period
  );
  return new;
exception when others then
  raise warning 'notify_on_bonus_insert failed for bonus %: %', new.id, sqlerrm;
  return new;
end;
$$;

drop trigger if exists bonuses_notify_on_insert on public.bonuses;
create trigger bonuses_notify_on_insert
  after insert on public.bonuses
  for each row execute function public.notify_on_bonus_insert();

create or replace function public.notify_on_bonus_reversed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.notifications (organization_id, profile_id, type, title, body, link)
  values (
    new.organization_id,
    new.employee_id,
    'bonus_reversed',
    'Bonus reversed',
    format('The %s bonus (%s) was reversed%s.',
      public.format_kes(new.amount),
      public.notification_snippet(new.reason, 50),
      case when coalesce(btrim(new.reversed_reason), '') = '' then ''
           else ': ' || public.notification_snippet(new.reversed_reason) end),
    '/me/payslip?month=' || new.pay_period
  );
  return new;
exception when others then
  raise warning 'notify_on_bonus_reversed failed for bonus %: %', new.id, sqlerrm;
  return new;
end;
$$;

drop trigger if exists bonuses_notify_on_reversed on public.bonuses;
create trigger bonuses_notify_on_reversed
  after update on public.bonuses
  for each row
  when (old.is_reversed = false and new.is_reversed = true)
  execute function public.notify_on_bonus_reversed();

-- ---------------------------------------------------------------------
-- 6. Period close — one pay summary per employee
-- ---------------------------------------------------------------------
-- Fires on open -> closed only, after close_pay_period() has written the
-- pay_period_entries snapshot in the same transaction. Closing again after a
-- reopen sends a fresh summary, which is right: the figures may have changed.
create or replace function public.notify_on_pay_period_closed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_label text := to_char(new.start_date, 'FMMonth YYYY');
begin
  insert into public.notifications (organization_id, profile_id, type, title, body, link)
  select
    e.organization_id,
    e.employee_id,
    'pay_summary',
    'Your ' || to_char(new.start_date, 'FMMonth') || ' pay summary is ready',
    format('%s: +%s bonuses, -%s deductions%s.',
      v_label,
      public.format_kes(e.total_bonuses),
      public.format_kes(e.total_deductions),
      case when e.net_pay is null then ''
           else ', net ' || public.format_kes(e.net_pay) end),
    '/me/payslip?month=' || new.period
  from public.pay_period_entries e
  where e.pay_period_id = new.id;
  return new;
exception when others then
  raise warning 'notify_on_pay_period_closed failed for period %: %', new.id, sqlerrm;
  return new;
end;
$$;

drop trigger if exists pay_periods_notify_on_closed on public.pay_periods;
create trigger pay_periods_notify_on_closed
  after update on public.pay_periods
  for each row
  when (old.status = 'open' and new.status = 'closed')
  execute function public.notify_on_pay_period_closed();

-- Trigger functions are never called directly; keep them off the API surface.
revoke execute on function public.notify_on_deduction_reversed() from public, anon, authenticated;
revoke execute on function public.notify_on_bonus_insert() from public, anon, authenticated;
revoke execute on function public.notify_on_bonus_reversed() from public, anon, authenticated;
revoke execute on function public.notify_on_pay_period_closed() from public, anon, authenticated;

comment on table public.notifications is
  'FR-NOT-01 to 04 + Phase 21 FR-NTF. Populated entirely server-side by triggers (deductions, bonuses, leave_requests, messages, pay_periods) and by run_day_close() / check_expiring_documents() — never inserted by client code.';
