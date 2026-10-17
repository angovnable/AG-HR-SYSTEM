-- 0033_night_shifts.sql
-- Phase 31 — Night Shifts (FR-NSH-01 .. FR-NSH-10)
--
-- An employee applies, in the app, for a pre-agreed night shift. The admin is
-- told at once and can reject early. After the shift date has passed the admin
-- approves it AS A WHOLE (no minimum hours; clock events are evidence only) and
-- ONE flat amount is added to the pay period of the shift's start date.
--
--   net = base + bonuses + overtime + night shifts - deductions
--
-- What this migration does, in order:
--   1. Settings: organization_settings.night_shift_amount_kes (0 = night shifts
--      are off) and night_shift_window_start (default 18:00).
--   2. notifications_type_check restated IN FULL (0031 list + 4 night-shift types).
--   3. night_shifts: an append-only ledger. Clients have NO write policy; every
--      change goes through the SECURITY DEFINER functions below, which validate,
--      write the row AND its audit_log entry in one transaction. A state-machine
--      trigger and a closed-period guard back that up (overtime / bonus pattern).
--   4. Shared helpers: night_shift_applied_on(), night_shift_hold(),
--      night_shift_rest_day(), release_night_shift_hold().
--   5. Overtime hook: overtime_records gains status 'superseded' (restored when
--      the night shift is rejected, withdrawn or reversed).
--   6. The RPCs: apply_night_shift(), approve_night_shift(), reject_night_shift(),
--      cancel_night_shift(), reverse_night_shift(), update_night_shift_settings().
--   7. non_deductible_day_reason() redefined (0030 body + 'post_night_shift').
--   8. _record_clock_event_core() redefined (0032 body + night-shift clock-ins).
--   9. run_day_close() split: the body now lives in day_close_core(date,
--      employee, send_summary) so a single employee can be re-run safely; the
--      0028 body gains ONLY the held-day skip, the single-employee filter, the
--      summary switch and one counter. run_day_close(date) is a one-line wrapper.
--  10. run_overtime_check() / approve_overtime() / reject_overtime() redefined
--      from 0031 (the marked "PHASE 31" spot; a clearer error for superseded rows).
--  11. Notification triggers (admin: applied; employee: recorded for you,
--      approved, rejected, reversed).
--  12. Pay-period snapshot carries night shifts; close_pay_period() redefined
--      from the 0031 body and notify_on_pay_period_closed() from the 0031 body.
--
-- The rules (guide, Phase 31):
--   * Pre-agreed outside the system. The EMPLOYEE applies for the shift date
--     (today or later); an admin may also record one on an employee's behalf.
--     One active (pending or approved) night shift per employee per date.
--   * Approval is allowed once the shift date has passed, pays the flat amount
--     in force at approval into the pay period of the shift's START date, and
--     is audited. Rejection needs a reason and is allowed at any time.
--   * Attendance. The night's clock-in is attached to the shift, never to the
--     day-shift lateness logic, and creates no attendance row. The SHIFT DATE
--     itself follows normal attendance rules (a day not attended is a genuine
--     absence the admin can correct with the existing override). The FOLLOWING
--     DAY is skipped: no lateness and no absence whether or not the employee
--     comes in. While the shift is still PENDING that day's deduction is HELD
--     (not written); approval makes the skip final; rejection (or withdrawal, or
--     a reversal) re-runs the normal rules for that employee and date.
--   * Night and overtime never pay the same hours: no overtime record is opened
--     for a pending or approved night shift, and an existing open/pending one is
--     marked 'superseded' (restored if the night shift goes away).
--
-- Judgement calls (change at sign-off if you disagree):
--   1. Which first clock-in of the shift date is "the night's"? The one at or
--      after organization_settings.night_shift_window_start (default 18:00)
--      when an active night shift exists for that date. Earlier ones are the
--      ordinary day shift. This is the only extra setting; the guide had none.
--   2. The pay period is the month of the shift's START date (guide judgement
--      call #4): a 31 Oct night shift pays into October.
--   3. A reversed approval releases the hold exactly like a rejection: it
--      re-runs the normal rules for the following day. A reversal means the
--      approval was wrong, and a skipped day must not outlive it.
--   4. A fourth type, 'night_shift_reversed', beyond the three the guide lists
--      (mirrors overtime_reversed / bonus_reversed).
--   5. Employees may withdraw a pending application until the shift date begins
--      ('cancelled'); afterwards only an admin can reject it.
--   6. If the following day was ALREADY closed (an admin recorded the shift
--      late), approval does not rewrite history: it reports the existing
--      deduction so the admin can reverse it on Payroll if it should not stand.
--   7. Re-running a day after a rejection in a CLOSED pay period cannot write
--      the deduction (the 0021 guard); the rejection stands and the admins get
--      a 'pay_period_blocked' notice, the same as day-close itself.

-- ---------------------------------------------------------------------
-- 1. Settings
-- ---------------------------------------------------------------------
alter table public.organization_settings
  add column night_shift_amount_kes  numeric(10, 2) not null default 0,
  add column night_shift_window_start time          not null default '18:00',
  add constraint organization_settings_night_amount_check
    check (night_shift_amount_kes >= 0),
  add constraint organization_settings_night_window_check
    check (night_shift_window_start >= time '12:00');

comment on column public.organization_settings.night_shift_amount_kes is
  'FR-NSH-02: ONE flat amount per approved night shift, the same for every employee. 0 = night shifts are switched off (nobody can apply). Frozen onto the shift row at approval.';
comment on column public.organization_settings.night_shift_window_start is
  'Phase 31: on a date with an active night shift, a first clock-in at or after this local (Africa/Nairobi) time belongs to the night shift, not to the day shift. Default 18:00.';

-- ---------------------------------------------------------------------
-- 2. Notification types — FULL list restated (0031 is the latest).
--    Additions: night_shift_applied (to admins; also "recorded for you" to the
--    employee), night_shift_approved, night_shift_rejected, night_shift_reversed.
-- ---------------------------------------------------------------------
alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type in (
    'deduction_applied', 'leave_reviewed', 'leave_pending', 'day_close_summary',
    'document_expiring', 'contract_expiring', 'new_message', 'pay_period_blocked',
    'bonus_awarded', 'bonus_reversed', 'deduction_reversed', 'pay_summary',
    'payslip_ready',
    'lateness_deduction_admin',
    'company_closure',
    'overtime_pending', 'overtime_approved', 'overtime_rejected', 'overtime_reversed',
    'night_shift_applied', 'night_shift_approved', 'night_shift_rejected', 'night_shift_reversed'
  ));

-- ---------------------------------------------------------------------
-- 3. night_shifts
-- ---------------------------------------------------------------------
create table public.night_shifts (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id),
  employee_id      uuid not null references public.profiles (id),
  -- The Africa/Nairobi date the shift STARTS on (the evening it begins).
  shift_date       date not null,
  status           text not null default 'pending'
                   check (status in ('pending', 'approved', 'rejected', 'cancelled')),

  -- Who applied (the employee, or an admin recording it for them) and why.
  applied_by       uuid not null references public.profiles (id),
  note             text,

  -- Decision (approve / reject)
  decided_by       uuid references public.profiles (id),
  decided_at       timestamptz,
  decision_reason  text,

  -- Payment, frozen at approval (a later amount change never reinterprets it)
  amount           numeric(12, 2) check (amount is null or amount > 0),
  pay_period       text check (pay_period is null or pay_period ~ '^\d{4}-(0[1-9]|1[0-2])$'),

  -- Reversal (approved shifts only)
  is_reversed      boolean not null default false,
  reversed_reason  text,
  reversed_by      uuid references public.profiles (id),
  reversed_at      timestamptz,

  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  check ((status = 'approved') = (amount is not null and pay_period is not null)),
  check (status not in ('approved', 'rejected') or (decided_by is not null and decided_at is not null)),
  check (status <> 'rejected' or length(btrim(coalesce(decision_reason, ''))) > 0),
  check (not is_reversed or (status = 'approved' and length(btrim(coalesce(reversed_reason, ''))) > 0))
);

comment on table public.night_shifts is
  'FR-NSH-03: append-only night-shift ledger, mirrored on overtime_records / bonuses. status: pending (applied) -> approved | rejected | cancelled (withdrawn by the employee before the shift date). No client write policy and no delete policy: rows are written only by apply_/approve_/reject_/cancel_/reverse_night_shift(), all audited. pay_period is the Nairobi YYYY-MM of shift_date.';

-- One ACTIVE night shift per employee per date. A rejected, withdrawn or
-- reversed row stays visible but frees the date for a fresh application.
create unique index night_shifts_one_active_per_date
  on public.night_shifts (employee_id, shift_date)
  where status in ('pending', 'approved') and not is_reversed;

create index night_shifts_org_status on public.night_shifts (organization_id, status, shift_date desc);
create index night_shifts_employee_period on public.night_shifts (employee_id, pay_period);

create trigger night_shifts_set_updated_at
  before update on public.night_shifts
  for each row execute function public.set_updated_at();

alter table public.night_shifts enable row level security;

create policy "night_shifts_select"
  on public.night_shifts for select to authenticated
  using (
    public.is_super_admin()
    or (organization_id = public.current_org_id() and (employee_id = auth.uid() or public.is_org_staff()))
  );

-- State machine + freeze (belt and braces: there is no client write policy, but
-- definer code and the service role bypass RLS).
create or replace function public.night_shifts_guard()
returns trigger
language plpgsql
as $$
begin
  if (old.organization_id, old.employee_id, old.shift_date, old.applied_by, old.note, old.created_at)
     is distinct from
     (new.organization_id, new.employee_id, new.shift_date, new.applied_by, new.note, new.created_at) then
    raise exception 'A night shift''s identity cannot be edited.';
  end if;

  if old.status in ('approved', 'rejected', 'cancelled') then
    if new.status <> old.status then
      raise exception 'A decided night shift cannot change status — reverse it instead.';
    end if;
    if (old.decided_by, old.decided_at, old.decision_reason, old.amount, old.pay_period)
       is distinct from
       (new.decided_by, new.decided_at, new.decision_reason, new.amount, new.pay_period) then
      raise exception 'A decided night shift cannot be edited — reverse it and apply again.';
    end if;
    if old.is_reversed and not new.is_reversed then
      raise exception 'A reversed night shift cannot be un-reversed.';
    end if;
    if old.is_reversed and (old.reversed_reason, old.reversed_by, old.reversed_at)
       is distinct from (new.reversed_reason, new.reversed_by, new.reversed_at) then
      raise exception 'A night shift can only be reversed once.';
    end if;
  else
    if new.is_reversed then
      raise exception 'Only an approved night shift can be reversed.';
    end if;
  end if;
  return new;
end;
$$;

create trigger night_shifts_guard
  before update on public.night_shifts
  for each row execute function public.night_shifts_guard();

-- Closed-period guard — same rule as bonuses and overtime: refuse to approve or
-- reverse into a closed pay period.
create or replace function public.guard_night_shift_closed_period()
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
    raise exception 'Pay period % is closed — reopen it before approving or reversing a night shift in it.', new.pay_period
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger night_shifts_guard_closed_period
  before update on public.night_shifts
  for each row
  when (
    (old.status is distinct from new.status and new.status = 'approved')
    or old.is_reversed is distinct from new.is_reversed
  )
  execute function public.guard_night_shift_closed_period();

-- ---------------------------------------------------------------------
-- 4. Shared helpers (service_role / definer callers only)
-- ---------------------------------------------------------------------

-- Does the employee have an ACTIVE (pending or approved, not reversed) night
-- shift starting on this date? Used by clock-in classification and the
-- overtime job.
create or replace function public.night_shift_applied_on(p_employee_id uuid, p_date date)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.night_shifts
    where employee_id = p_employee_id and shift_date = p_date
      and status in ('pending', 'approved') and not is_reversed
  )
$$;

-- Is this date HELD? True when the PREVIOUS date has a night shift that is still
-- pending: the day after it is neither deducted nor cleared until the admin
-- decides (guide judgement call #11).
create or replace function public.night_shift_hold(p_employee_id uuid, p_date date)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.night_shifts
    where employee_id = p_employee_id and shift_date = p_date - 1
      and status = 'pending' and not is_reversed
  )
$$;

-- Is this date the rest day after an APPROVED night shift?
create or replace function public.night_shift_rest_day(p_employee_id uuid, p_date date)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.night_shifts
    where employee_id = p_employee_id and shift_date = p_date - 1
      and status = 'approved' and not is_reversed
  )
$$;

revoke all on function public.night_shift_applied_on(uuid, date) from public, anon, authenticated;
revoke all on function public.night_shift_hold(uuid, date) from public, anon, authenticated;
revoke all on function public.night_shift_rest_day(uuid, date) from public, anon, authenticated;
grant execute on function public.night_shift_applied_on(uuid, date) to service_role;
grant execute on function public.night_shift_hold(uuid, date) to service_role;
grant execute on function public.night_shift_rest_day(uuid, date) to service_role;

-- ---------------------------------------------------------------------
-- 5. Overtime hook: a 'superseded' status.
--    An overtime record that is open or pending when a night shift covers its
--    night is set aside, remembering where it was; it is restored when the
--    night shift is rejected, withdrawn or reversed. An APPROVED overtime
--    record is never touched: the application is refused instead.
-- ---------------------------------------------------------------------
alter table public.overtime_records
  drop constraint overtime_records_status_check;
alter table public.overtime_records
  add constraint overtime_records_status_check
    check (status in ('open', 'pending', 'approved', 'rejected', 'cancelled', 'superseded'));

alter table public.overtime_records
  add column status_before_superseded text
    check (status_before_superseded is null or status_before_superseded in ('open', 'pending')),
  add constraint overtime_records_superseded_check
    check ((status = 'superseded') = (status_before_superseded is not null));

comment on column public.overtime_records.status_before_superseded is
  'Phase 31: set while status = ''superseded'' (a night shift covers this night) so the record can be restored to open/pending if the night shift is rejected, withdrawn or reversed.';

-- overtime_records_guard() — the 0031 body; ONLY additions: the superseded
-- transitions (open/pending -> superseded -> back to where it was).
create or replace function public.overtime_records_guard()
returns trigger
language plpgsql
as $$
begin
  if (old.organization_id, old.employee_id, old.work_location_id, old.work_date,
      old.overtime_start_at, old.counted_from, old.created_at)
     is distinct from
     (new.organization_id, new.employee_id, new.work_location_id, new.work_date,
      new.overtime_start_at, new.counted_from, new.created_at) then
    raise exception 'An overtime record''s identity cannot be edited.';
  end if;

  if old.status in ('approved', 'rejected', 'cancelled') then
    if new.status <> old.status then
      raise exception 'A decided overtime record cannot change status — reverse it instead.';
    end if;
    if (old.decided_by, old.decided_at, old.decision_reason, old.corrected_end_at, old.ended_at,
        old.minutes_worked, old.no_clock_out, old.paid_minutes, old.rate_per_hour, old.amount,
        old.capped, old.pay_period)
       is distinct from
       (new.decided_by, new.decided_at, new.decision_reason, new.corrected_end_at, new.ended_at,
        new.minutes_worked, new.no_clock_out, new.paid_minutes, new.rate_per_hour, new.amount,
        new.capped, new.pay_period) then
      raise exception 'A decided overtime record cannot be edited — reverse it and let the employee''s next overtime be recorded again.';
    end if;
    if old.is_reversed and not new.is_reversed then
      raise exception 'A reversed overtime record cannot be un-reversed.';
    end if;
    if old.is_reversed and (old.reversed_reason, old.reversed_by, old.reversed_at)
       is distinct from (new.reversed_reason, new.reversed_by, new.reversed_at) then
      raise exception 'An overtime record can only be reversed once.';
    end if;
  else
    if new.is_reversed then
      raise exception 'Only an approved overtime record can be reversed.';
    end if;
    if old.status = 'pending' and new.status not in ('pending', 'approved', 'rejected', 'superseded') then
      raise exception 'A completed overtime record can only be approved or rejected.';
    end if;
    if old.status = 'open' and new.status = 'superseded' and new.status_before_superseded is distinct from 'open' then
      raise exception 'A superseded overtime record must remember its previous status.';
    end if;
    if old.status = 'pending' and new.status = 'superseded' and new.status_before_superseded is distinct from 'pending' then
      raise exception 'A superseded overtime record must remember its previous status.';
    end if;
    if old.status = 'superseded' and new.status not in ('superseded', old.status_before_superseded) then
      raise exception 'A superseded overtime record can only be restored to where it was.';
    end if;
    if old.no_clock_out and not new.no_clock_out then
      raise exception 'The no-clock-out flag cannot be cleared.';
    end if;
  end if;
  return new;
end;
$$;

-- Sets aside the open/pending overtime of one night; refuses when it is already
-- approved (and not reversed). Called inside apply_night_shift().
create or replace function public.supersede_overtime_for_night(
  p_employee_id uuid, p_date date, p_by_staff boolean
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.overtime_records%rowtype;
begin
  select * into v_row from public.overtime_records
  where employee_id = p_employee_id and work_date = p_date
  for update;
  if not found then
    return;
  end if;

  if v_row.status = 'approved' and not v_row.is_reversed then
    if p_by_staff then
      raise exception 'Overtime for that night was already approved and paid. Reverse it on the Overtime page first — a night shift and overtime never pay the same hours.';
    end if;
    raise exception 'Overtime for that night was already approved, so a night shift cannot be added. Ask an administrator.';
  end if;

  if v_row.status in ('open', 'pending') then
    update public.overtime_records
    set status = 'superseded', status_before_superseded = v_row.status
    where id = v_row.id;
  end if;
end;
$$;

-- Puts a set-aside overtime record back where it was.
create or replace function public.restore_overtime_for_night(p_employee_id uuid, p_date date)
returns void
language sql
security definer
set search_path = public
as $$
  update public.overtime_records
  set status = status_before_superseded, status_before_superseded = null
  where employee_id = p_employee_id and work_date = p_date and status = 'superseded';
$$;

revoke all on function public.supersede_overtime_for_night(uuid, date, boolean) from public, anon, authenticated;
revoke all on function public.restore_overtime_for_night(uuid, date) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 5b. release_night_shift_hold — the night shift is gone (rejected, withdrawn
--     or reversed): the following day goes back to the NORMAL rules.
--
--     1. Overtime that was set aside is restored.
--     2. The following day's attendance row, if the employee clocked in that
--        day, is re-classified from its real clock-in time (it was stored as
--        on time with a night-shift reason while the shift stood). Manual
--        overrides are never re-classified.
--     3. If that day has already ended, the day-close rules are re-run for
--        THIS employee and date only (day_close_core, no summary notice): an
--        absence or lateness deduction is written now, exactly as the
--        scheduled job would have. If the day is still today or in the future
--        the scheduled job will do it.
--     A closed pay period cannot take the deduction (the 0021 guard raises for
--     user-initiated writes): the release itself still succeeds and the admins
--     are told (judgement call #7).
-- ---------------------------------------------------------------------
create or replace function public.release_night_shift_hold(p_employee_id uuid, p_shift_date date)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_next      date := p_shift_date + 1;
  v_org       uuid;
  v_name      text;
  v_blocked   boolean := false;
  v_rerun     boolean := false;
  v_period    text;
begin
  select organization_id, full_name into v_org, v_name from public.profiles where id = p_employee_id;
  if v_org is null then
    return jsonb_build_object('rerun', false, 'blocked', false);
  end if;

  perform public.restore_overtime_for_night(p_employee_id, p_shift_date);

  -- 2. Re-classify the following day's clock-in with the ordinary rule.
  update public.attendance_days a
  set status = case
                 when (a.first_clock_in_at at time zone 'Africa/Nairobi')::time
                      <= l.start_time + make_interval(mins => l.grace_period_minutes)
                   then 'on_time' else 'late' end,
      minutes_late = case
                 when (a.first_clock_in_at at time zone 'Africa/Nairobi')::time
                      <= l.start_time + make_interval(mins => l.grace_period_minutes)
                   then 0
                 else greatest(0, greatest(0, ceil(extract(epoch from
                        ((a.first_clock_in_at at time zone 'Africa/Nairobi')::time - l.start_time)) / 60)::int)
                        - l.grace_period_minutes) end,
      late_minutes_since_start = greatest(0, ceil(extract(epoch from
                        ((a.first_clock_in_at at time zone 'Africa/Nairobi')::time - l.start_time)) / 60)::int),
      non_deductible_reason = null
  from public.work_locations l
  where a.employee_id = p_employee_id
    and a.work_date = v_next
    and l.id = a.work_location_id
    and a.non_deductible_reason in ('night_shift_pending', 'post_night_shift')
    and a.is_manual_override = false
    and a.first_clock_in_at is not null
    and a.status in ('on_time', 'late');

  -- A row that cannot be re-classified (manual override, no clock-in time) just
  -- loses the night-shift label, so it no longer reads as "rest day".
  update public.attendance_days
  set non_deductible_reason = null
  where employee_id = p_employee_id and work_date = v_next
    and non_deductible_reason in ('night_shift_pending', 'post_night_shift');

  -- 3. Re-run day-close for this employee and date once that day has ended.
  if v_next < public.nairobi_today() then
    v_rerun := true;
    begin
      perform public.day_close_core(v_next, p_employee_id, false);
    exception when others then
      v_blocked := true;
      v_period := public.pay_period_of(v_next);
      raise warning 'release_night_shift_hold: re-running % for employee % failed: %', v_next, p_employee_id, sqlerrm;
      insert into public.notifications (organization_id, profile_id, type, title, body, link)
      select v_org, p.id, 'pay_period_blocked',
             'A deduction could not be re-applied',
             format('The night shift for %s on %s no longer stands, but the deduction for %s could not be written: %s',
                    coalesce(v_name, 'an employee'), to_char(p_shift_date, 'FMDD Mon'),
                    to_char(v_next, 'FMDD Mon'), public.notification_snippet(sqlerrm, 120)),
             '/admin/payroll?month=' || v_period
      from public.profiles p
      where p.organization_id = v_org and p.role in ('org_admin', 'hr_admin') and p.status = 'active';
    end;
  end if;

  return jsonb_build_object('rerun', v_rerun, 'blocked', v_blocked);
end;
$$;

revoke all on function public.release_night_shift_hold(uuid, date) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 6. The RPCs
-- ---------------------------------------------------------------------

-- Apply for a night shift. p_employee NULL = for yourself (the employee flow).
-- An org admin / HR admin may pass an employee to record one on their behalf.
create or replace function public.apply_night_shift(
  p_shift_date date,
  p_employee uuid default null,
  p_note text default null
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor   uuid := auth.uid();
  v_org     uuid := public.current_org_id();
  v_staff   boolean := public.is_org_staff();
  v_target  uuid;
  v_emp     public.profiles%rowtype;
  v_set     public.organization_settings%rowtype;
  v_today   date := public.nairobi_today();
  v_note    text := nullif(btrim(coalesce(p_note, '')), '');
  v_id      uuid;
begin
  if v_actor is null then
    raise exception 'You must be signed in to apply for a night shift.';
  end if;
  if p_shift_date is null then
    raise exception 'Choose the date the night shift starts.';
  end if;

  v_target := coalesce(p_employee, v_actor);
  if v_target <> v_actor and not v_staff then
    raise exception 'You can only apply for your own night shift.';
  end if;

  select * into v_emp from public.profiles
  where id = v_target and organization_id = v_org and role = 'employee' and status = 'active';
  if not found then
    raise exception 'Employee not found.';
  end if;

  select * into v_set from public.organization_settings where organization_id = v_org;
  if not found or coalesce(v_set.night_shift_amount_kes, 0) <= 0 then
    raise exception 'Night shifts are not switched on yet — an administrator needs to set the night-shift amount.';
  end if;

  -- Dates: an employee applies for today or later; an admin may also record one
  -- for the last 31 days (e.g. an agreement made by phone). 60 days ahead at most.
  if v_staff and v_target <> v_actor then
    if p_shift_date < v_today - 31 then
      raise exception 'A night shift can only be recorded for the last 31 days or the next 60.';
    end if;
  elsif p_shift_date < v_today then
    raise exception 'A night shift must be applied for on or before the day it starts. Ask an administrator to record it.';
  end if;
  if p_shift_date > v_today + 60 then
    raise exception 'A night shift can only be applied for up to 60 days ahead.';
  end if;

  if exists (
    select 1 from public.night_shifts
    where employee_id = v_target and shift_date = p_shift_date
      and status in ('pending', 'approved') and not is_reversed
  ) then
    raise exception 'A night shift for % is already pending or approved.', to_char(p_shift_date, 'FMDD Mon YYYY');
  end if;

  -- Night and overtime never pay the same hours.
  perform public.supersede_overtime_for_night(v_target, p_shift_date, v_staff);

  insert into public.night_shifts (organization_id, employee_id, shift_date, applied_by, note)
  values (v_org, v_target, p_shift_date, v_actor, v_note)
  returning id into v_id;

  insert into public.audit_log (organization_id, actor_id, action, target_table, target_id, reason, metadata)
  values (v_org, v_actor,
          case when v_target = v_actor then 'night_shift_applied' else 'night_shift_recorded' end,
          'night_shifts', v_id, v_note,
          jsonb_build_object('employee_id', v_target, 'shift_date', p_shift_date));

  return v_id;
end;
$$;

-- Approve a night shift as a whole, once its date has passed.
create or replace function public.approve_night_shift(p_shift uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor  uuid := auth.uid();
  v_org    uuid := public.current_org_id();
  v_row    public.night_shifts%rowtype;
  v_set    public.organization_settings%rowtype;
  v_period text;
  v_next   date;
  v_exist  numeric;
begin
  if v_actor is null or not public.is_org_staff() then
    raise exception 'Only an administrator can approve a night shift.';
  end if;

  select * into v_row from public.night_shifts
  where id = p_shift and organization_id = v_org for update;
  if not found then
    raise exception 'Night shift not found.';
  end if;
  if v_row.status <> 'pending' then
    raise exception 'This night shift has already been decided.';
  end if;
  if v_row.shift_date >= public.nairobi_today() then
    raise exception 'A night shift can be approved once the shift date has passed (from %).',
      to_char(v_row.shift_date + 1, 'FMDD Mon YYYY');
  end if;

  select * into v_set from public.organization_settings where organization_id = v_org;
  if not found or coalesce(v_set.night_shift_amount_kes, 0) <= 0 then
    raise exception 'Set the night-shift amount before approving a night shift.';
  end if;

  v_period := public.pay_period_of(v_row.shift_date);

  update public.night_shifts
  set status = 'approved', decided_by = v_actor, decided_at = now(),
      amount = v_set.night_shift_amount_kes, pay_period = v_period
  where id = p_shift;

  -- The skip of the following day is now final: label (and clear any lateness
  -- stored from a clock-in made while the shift was pending).
  v_next := v_row.shift_date + 1;
  update public.attendance_days
  set non_deductible_reason = 'post_night_shift',
      status = case when status = 'late' then 'on_time' else status end,
      minutes_late = 0,
      late_minutes_since_start = 0
  where employee_id = v_row.employee_id and work_date = v_next
    and is_manual_override = false
    and status in ('on_time', 'late')
    and (non_deductible_reason is null or non_deductible_reason = 'night_shift_pending');

  -- If that day was already closed before the shift was recorded, history is not
  -- rewritten: tell the admin what is there so they can reverse it.
  select sum(amount) into v_exist from public.deductions
  where employee_id = v_row.employee_id and work_date = v_next
    and deduction_type in ('late', 'absent') and not is_reversed;

  insert into public.audit_log (organization_id, actor_id, action, target_table, target_id, metadata)
  values (v_org, v_actor, 'night_shift_approved', 'night_shifts', p_shift,
          jsonb_build_object('employee_id', v_row.employee_id, 'shift_date', v_row.shift_date,
                             'pay_period', v_period, 'amount', v_set.night_shift_amount_kes,
                             'next_day_deduction', v_exist));

  return jsonb_build_object('amount', v_set.night_shift_amount_kes, 'pay_period', v_period,
                            'next_day', v_next, 'next_day_deduction', v_exist);
end;
$$;

-- Reject (a reason is required — the employee is told it). Allowed at any time
-- while the shift is pending, including before the shift date.
create or replace function public.reject_night_shift(p_shift uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor  uuid := auth.uid();
  v_org    uuid := public.current_org_id();
  v_row    public.night_shifts%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if v_actor is null or not public.is_org_staff() then
    raise exception 'Only an administrator can reject a night shift.';
  end if;
  if v_reason = '' then
    raise exception 'A reason is required to reject a night shift — the employee is told it.';
  end if;

  select * into v_row from public.night_shifts
  where id = p_shift and organization_id = v_org for update;
  if not found then
    raise exception 'Night shift not found.';
  end if;
  if v_row.status <> 'pending' then
    raise exception 'This night shift has already been decided.';
  end if;

  update public.night_shifts
  set status = 'rejected', decided_by = v_actor, decided_at = now(), decision_reason = v_reason
  where id = p_shift;

  insert into public.audit_log (organization_id, actor_id, action, target_table, target_id, reason, metadata)
  values (v_org, v_actor, 'night_shift_rejected', 'night_shifts', p_shift, v_reason,
          jsonb_build_object('employee_id', v_row.employee_id, 'shift_date', v_row.shift_date));

  perform public.release_night_shift_hold(v_row.employee_id, v_row.shift_date);
end;
$$;

-- The employee withdraws their own pending application, until the shift date begins.
create or replace function public.cancel_night_shift(p_shift uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_org   uuid := public.current_org_id();
  v_row   public.night_shifts%rowtype;
begin
  if v_actor is null then
    raise exception 'You must be signed in.';
  end if;

  select * into v_row from public.night_shifts
  where id = p_shift and organization_id = v_org and employee_id = v_actor for update;
  if not found then
    raise exception 'Night shift not found.';
  end if;
  if v_row.status <> 'pending' then
    raise exception 'Only a pending night shift can be withdrawn.';
  end if;
  if v_row.shift_date < public.nairobi_today() then
    raise exception 'The shift date has begun — ask an administrator to reject it.';
  end if;

  update public.night_shifts set status = 'cancelled' where id = p_shift;

  insert into public.audit_log (organization_id, actor_id, action, target_table, target_id, metadata)
  values (v_org, v_actor, 'night_shift_withdrawn', 'night_shifts', p_shift,
          jsonb_build_object('employee_id', v_row.employee_id, 'shift_date', v_row.shift_date));

  perform public.release_night_shift_hold(v_row.employee_id, v_row.shift_date);
end;
$$;

-- A wrong approval is reversed with a reason, never deleted (mirrors overtime).
-- The following day goes back to the normal rules (judgement call #3).
create or replace function public.reverse_night_shift(p_shift uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor  uuid := auth.uid();
  v_org    uuid := public.current_org_id();
  v_row    public.night_shifts%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_out    jsonb;
begin
  if v_actor is null or not public.is_org_staff() then
    raise exception 'Only an administrator can reverse a night shift.';
  end if;
  if v_reason = '' then
    raise exception 'A reason is required to reverse a night shift.';
  end if;

  select * into v_row from public.night_shifts
  where id = p_shift and organization_id = v_org for update;
  if not found then
    raise exception 'Night shift not found.';
  end if;
  if v_row.status <> 'approved' then
    raise exception 'Only an approved night shift can be reversed.';
  end if;
  if v_row.is_reversed then
    raise exception 'This night shift was already reversed.';
  end if;

  update public.night_shifts
  set is_reversed = true, reversed_reason = v_reason, reversed_by = v_actor, reversed_at = now()
  where id = p_shift;

  insert into public.audit_log (organization_id, actor_id, action, target_table, target_id, reason, metadata)
  values (v_org, v_actor, 'night_shift_reversed', 'night_shifts', p_shift, v_reason,
          jsonb_build_object('employee_id', v_row.employee_id, 'shift_date', v_row.shift_date,
                             'amount', v_row.amount, 'pay_period', v_row.pay_period));

  v_out := public.release_night_shift_hold(v_row.employee_id, v_row.shift_date);
  return v_out;
end;
$$;

-- Audited settings writer (it changes what people are paid).
create or replace function public.update_night_shift_settings(p_amount numeric, p_window_start time)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_org   uuid := public.current_org_id();
  v_old   public.organization_settings%rowtype;
begin
  if v_actor is null or not public.is_org_staff() then
    raise exception 'Only an administrator can change night-shift settings.';
  end if;
  if p_amount is null or p_amount < 0 or p_amount > 100000 then
    raise exception 'The night-shift amount must be between KES 0 and KES 100,000 (0 switches night shifts off).';
  end if;
  if p_window_start is null or p_window_start < time '12:00' then
    raise exception 'The night shift window must start at 12:00 or later.';
  end if;

  select * into v_old from public.organization_settings where organization_id = v_org for update;
  if not found then
    raise exception 'Organization settings not found.';
  end if;

  update public.organization_settings
  set night_shift_amount_kes = round(p_amount, 2),
      night_shift_window_start = date_trunc('minute', p_window_start::interval)::time
  where organization_id = v_org;

  insert into public.audit_log (organization_id, actor_id, action, target_table, target_id, metadata)
  values (v_org, v_actor, 'night_shift_settings_updated', 'organization_settings', v_old.organization_id,
          jsonb_build_object('amount_before', v_old.night_shift_amount_kes, 'amount_after', round(p_amount, 2),
                             'window_before', v_old.night_shift_window_start, 'window_after', p_window_start));
end;
$$;

grant execute on function public.apply_night_shift(date, uuid, text) to authenticated;
grant execute on function public.approve_night_shift(uuid) to authenticated;
grant execute on function public.reject_night_shift(uuid, text) to authenticated;
grant execute on function public.cancel_night_shift(uuid) to authenticated;
grant execute on function public.reverse_night_shift(uuid, text) to authenticated;
grant execute on function public.update_night_shift_settings(numeric, time) to authenticated;

-- ---------------------------------------------------------------------
-- 7. non_deductible_day_reason — the 0030 body plus the 'post_night_shift'
--    branch. run_day_close(), record_clock_event() and the overtime job pick it
--    up with no further change.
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

  -- 3. The rest day after an APPROVED night shift (Phase 31, FR-NSH-06).
  --    A still-pending shift is NOT answered here: its following day is HELD
  --    (night_shift_hold()), a third outcome that run_day_close() handles itself
  --    rather than overloading NULL.
  if public.night_shift_rest_day(p_employee_id, p_work_date) then
    return 'post_night_shift';
  end if;

  return null;
end;
$$;

comment on function public.non_deductible_day_reason(uuid, date) is
  'The single "is this a non-deductible day for this employee?" rule. Public holidays (0028), company closure days for non-exempt staff (0030, Phase 29) and the rest day after an approved night shift (0033, Phase 31). A day after a PENDING night shift is HELD instead: see night_shift_hold(). NULL = normal deductible day.';

-- ---------------------------------------------------------------------
-- 8. _record_clock_event_core() — the 0032 body (which holds the 0029
--    geofence/lateness logic behind the server-authoritative clock); ONLY
--    changes: the night-shift clock-in branch, the pending-hold label, and a
--    'night_shift' flag in the result (diff it against 0032). Both
--    record_clock_event() and record_clock_event_v2() call this core, so the
--    night-shift rule applies to live and offline-queued taps alike.
-- ---------------------------------------------------------------------
create or replace function public._record_clock_event_core(
  p_event_type text,
  p_effective_at timestamptz,
  p_device_reported_at timestamptz,
  p_latitude double precision,
  p_longitude double precision,
  p_accuracy_meters double precision,
  p_time_source text,
  p_skew_seconds integer,
  p_flagged boolean,
  p_flag_reason text,
  p_attempt_id uuid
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
  v_reason      text;
  v_existing_day public.attendance_days%rowtype;
  v_dup         public.attendance_events%rowtype;
  v_night       boolean := false;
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

  begin
    insert into public.attendance_events (
      organization_id, employee_id, work_location_id, event_type,
      client_captured_at, latitude, longitude, accuracy_meters, distance_meters,
      device_reported_at, time_source, clock_skew_seconds, time_flagged, time_flag_reason, attempt_id
    ) values (
      v_employee.organization_id, v_employee.id, v_location.id, p_event_type,
      p_effective_at, p_latitude, p_longitude, p_accuracy_meters, v_distance,
      p_device_reported_at, p_time_source, p_skew_seconds, p_flagged, p_flag_reason, p_attempt_id
    )
    returning id into v_event_id;
  exception when unique_violation then
    -- Two requests for the same tap raced past the pre-check: the first one won.
    select * into v_dup from public.attendance_events
      where employee_id = v_employee.id and attempt_id = p_attempt_id;
    return public._clock_event_result(v_dup);
  end;

  v_status := null;
  v_minutes_late := null;

  if p_event_type = 'clock_in' then
    -- ASSUMPTION: single fixed timezone (Africa/Nairobi) for the whole platform.
    v_work_date := (p_effective_at at time zone 'Africa/Nairobi')::date;
    v_local_time := (p_effective_at at time zone 'Africa/Nairobi')::time;

    select * into v_existing_day from public.attendance_days
      where employee_id = v_employee.id and work_date = v_work_date;

    if not found then
      -- Phase 31: a first clock-in at or after the night-shift window on a date
      -- with an ACTIVE night shift belongs to the shift, not to the day shift:
      -- it is never late and creates no attendance row (the shift date itself
      -- follows normal attendance rules, so a day not attended is still a
      -- genuine absence at day-close).
      if public.night_shift_applied_on(v_employee.id, v_work_date)
         and v_local_time >= (select s.night_shift_window_start from public.organization_settings s
                              where s.organization_id = v_employee.organization_id) then
        v_night := true;
        v_status := 'on_time';
        v_minutes_late := 0;
        v_raw_late_minutes := 0;
        v_reason := null;
      else
        v_raw_late_minutes := greatest(
          0,
          ceil(extract(epoch from (v_local_time - v_location.start_time)) / 60)::int
        );

        v_reason := public.non_deductible_day_reason(v_employee.id, v_work_date);
        -- Phase 31: the day after a night shift that is still PENDING is held;
        -- the clock-in is stored as on time under a pending label until the
        -- admin decides (release_night_shift_hold() re-classifies it on a rejection).
        if v_reason is null and public.night_shift_hold(v_employee.id, v_work_date) then
          v_reason := 'night_shift_pending';
        end if;

        if v_reason is not null then
          v_status := 'on_time';
          v_minutes_late := 0;
          v_raw_late_minutes := 0;
        elsif v_local_time <= v_location.start_time + make_interval(mins => v_location.grace_period_minutes) then
          v_status := 'on_time';
          v_minutes_late := 0;
        else
          v_status := 'late';
          v_minutes_late := greatest(0, v_raw_late_minutes - v_location.grace_period_minutes);
        end if;

        insert into public.attendance_days (
          organization_id, employee_id, work_date, status,
          first_clock_in_at, minutes_late, work_location_id, late_minutes_since_start,
          non_deductible_reason
        ) values (
          v_employee.organization_id, v_employee.id, v_work_date, v_status,
          p_effective_at, v_minutes_late, v_location.id, v_raw_late_minutes,
          v_reason
        );
      end if;
    else
      v_status := v_existing_day.status;
      v_minutes_late := v_existing_day.minutes_late;
      v_raw_late_minutes := v_existing_day.late_minutes_since_start;
      v_reason := v_existing_day.non_deductible_reason;
    end if;
  end if;

  return jsonb_build_object(
    'success', true,
    'event_id', v_event_id,
    'distance_meters', v_distance,
    'status', v_status,
    'minutes_late', v_minutes_late,
    'late_minutes_since_start', v_raw_late_minutes,
    'non_deductible_reason', v_reason,
    'recorded_at', p_effective_at,
    'time_source', p_time_source,
    'time_flagged', p_flagged,
    'night_shift', v_night
  );
end;
$$;

revoke all on function public._record_clock_event_core(text, timestamptz, timestamptz, double precision, double precision, double precision, text, integer, boolean, text, uuid) from public, anon, authenticated;


-- ---------------------------------------------------------------------
-- 9. day_close_core() — the 0028 run_day_close() body with these and only
--    these changes:
--      (a) a held-day skip right after the shared non-deductible-day rule
--      (b) p_employee: limit the run to one employee (the release re-run)
--      (c) p_send_summary: the FR-NOT-04 summary is skipped for such a re-run
--      (d) the result gains a 'held_night_shift' counter
--    Everything else (work-week skip, leave exemption, absent branch, the
--    lateness rule and notices, the summary pass) is unchanged. Diff it.
-- ---------------------------------------------------------------------
create or replace function public.day_close_core(
  p_work_date date,
  p_employee uuid default null,
  p_send_summary boolean default true
)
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
  v_raw_minutes   integer;
  v_charge        record;
  v_new_id        uuid;
  v_amount_text   text;
  v_minutes_text  text;
  v_processed     integer := 0;
  v_absent_marked integer := 0;
  v_on_leave_marked integer := 0;
  v_deductions    integer := 0;
  v_late_deductions integer := 0;
  v_late_converted  integer := 0;
  v_held          integer := 0;
  v_org           record;
  v_admin         record;
begin
  -- ***********************************************************************
  -- (0033: this is the former body of run_day_close(); run_day_close(date) is now
  -- a wrapper over it. The WARNING below applies to THIS function.)
  -- WARNING TO FUTURE EDITORS: if you redefine this function again, you
  -- MUST re-include the leave/holiday checks below — see migration
  -- history in 0005-0008 and 0028. run_day_close() has now been silently
  -- regressed once already (0006_messaging.sql dropped the FR-LV-05
  -- leave exemption while adding the FR-NOT-04 summary, and the gap
  -- wasn't caught until 0008). Before shipping any further
  -- CREATE OR REPLACE of this function: diff the new body against this
  -- one and confirm every one of the following survives unchanged:
  --   1. the v_on_leave lookup against approved leave_requests, and the
  --      'on_leave' insert branch, for a date with no attendance row;
  --   2. the non-deductible-day skip (public.non_deductible_day_reason(),
  --      Phase 28A — holidays today; closure days / post-night-shift later).
  --      Extend THAT FUNCTION, never inline another skip rule here;
  --   3. the FR-NOT-04 end-of-day summary notification pass;
  --   4. the Phase 28A lateness rule: calc_lateness_charge(), the rule
  --      snapshot columns, and the employee + per-person admin notices;
  --   5. the Phase 31 held-day skip (night_shift_hold()), the single-employee
  --      filter (p_employee) and the summary switch (p_send_summary).
  -- Regression tests: supabase/tests/phase28a_day_close_regression.test.sql and
  -- supabase/tests/phase31_night_shifts.test.sql
  -- ***********************************************************************

  for v_employee in
    select p.*
    from public.profiles p
    where p.role = 'employee' and p.status = 'active' and p.work_location_id is not null
      and (p_employee is null or p.id = p_employee)
  loop
    select * into v_settings from public.organization_settings
      where organization_id = v_employee.organization_id;
    if not found then
      continue; -- shouldn't happen (every org gets a row via the trigger/backfill above), but skip defensively
    end if;

    if not (extract(dow from p_work_date)::int = any(v_settings.working_days_of_week)) then
      continue; -- not a working day per this organization's configured work week
    end if;

    if public.is_non_deductible_day(v_employee.id, p_work_date) then
      continue; -- Phase 28A: shared non-deductible-day rule (FR-REP-03 public holiday today)
    end if;

    -- Phase 31 (FR-NSH-07): the day after a night shift that is still PENDING is
    -- HELD — nothing is marked and nothing is deducted until the admin decides.
    -- Approval turns it into a skip (non_deductible_day_reason); rejection,
    -- withdrawal or a reversal re-runs this function for the employee and date.
    if public.night_shift_hold(v_employee.id, p_work_date) then
      v_held := v_held + 1;
      continue;
    end if;

    select * into v_day from public.attendance_days
      where employee_id = v_employee.id and work_date = p_work_date;

    if not found then
      -- FR-LV-05: an approved leave request covering this date means no
      -- clock-in was ever expected — mark on_leave, not absent, and skip
      -- the deduction entirely (no deductions row at all for on_leave).
      -- This is what 0006_messaging.sql dropped; restored here.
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
        -- FR-ATT-06's deferred half: no clock-in recorded on a working
        -- day for an employee with a location assigned => Absent.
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
      -- Phase 28A / FR-LAT-02..08. Minutes are RAW minutes since the official
      -- start time (late_minutes_since_start), never grace-adjusted; grace only
      -- decided that the day is 'late' at all (record_clock_event()).
      v_raw_minutes := coalesce(v_day.late_minutes_since_start, 0);
      if v_raw_minutes <= 0 then
        continue; -- nothing measurable (e.g. admin override to 'late' with no clock-in time): no row, no KES 0 notice
      end if;

      if coalesce(v_settings.working_days_per_month, 0) = 0 then
        continue; -- misconfigured — the daily cap needs the daily wage; same skip as the absent branch
      end if;

      -- Re-runs and back-fills: if a late/absent row already exists for this day
      -- (including a pre-Phase-28 'late' row, or a reversed one) leave the day alone.
      -- Without this, a day that would convert to an absence could be charged on
      -- top of an old 'late' row, because the unique index is per deduction_type.
      if exists (
        select 1 from public.deductions d
        where d.employee_id = v_employee.id and d.work_date = p_work_date
          and d.deduction_type in ('late', 'absent')
      ) then
        continue;
      end if;

      v_daily_rate := round(v_employee.base_salary / v_settings.working_days_per_month, 2);
      select * into v_charge from public.calc_lateness_charge(
        v_raw_minutes,
        v_settings.late_first_block_minutes,
        v_settings.late_first_block_amount_kes,
        v_daily_rate
      );

      v_new_id := null;
      insert into public.deductions (
        organization_id, employee_id, work_date, deduction_type, amount, attendance_day_id,
        late_minutes, rule_block_minutes, rule_block_amount_kes, converted_from_lateness
      ) values (
        v_employee.organization_id, v_employee.id, p_work_date,
        case when v_charge.converted then 'absent' else 'late' end,
        v_charge.charge_amount, v_day.id,
        v_raw_minutes, v_settings.late_first_block_minutes, v_settings.late_first_block_amount_kes,
        v_charge.converted
      )
      on conflict (employee_id, work_date, deduction_type) where deduction_type in ('late', 'absent') do nothing
      returning id into v_new_id;

      -- No id back = the row was not written (conflict, or the closed-pay-period
      -- guard in 0021 dropped it and already told the admins). Count nothing and
      -- notify nobody, so a re-run never double-notifies.
      if v_new_id is null then
        continue;
      end if;

      v_deductions := v_deductions + 1;
      v_late_deductions := v_late_deductions + 1;
      if v_charge.converted then
        v_late_converted := v_late_converted + 1;
      end if;

      -- Notifications (FR-LAT-06). Never allowed to abort the payroll batch, same
      -- failure policy as the trigger-based notices in 0018/0023. Nothing is sent
      -- for a zero charge (very low / zero salary): there is no amount to tell anyone.
      if v_charge.charge_amount > 0 then
        begin
          v_amount_text := 'KES ' || case
            when v_charge.charge_amount = trunc(v_charge.charge_amount)
              then to_char(v_charge.charge_amount, 'FM999,999,999,990')
            else to_char(v_charge.charge_amount, 'FM999,999,999,990.00') end;
          v_minutes_text := v_raw_minutes || case when v_raw_minutes = 1 then ' minute' else ' minutes' end;

          -- employee: type 'deduction_applied' (existing type, existing bell/pay-event handling)
          insert into public.notifications (organization_id, profile_id, type, title, body, link)
          values (
            v_employee.organization_id,
            v_employee.id,
            'deduction_applied',
            case when v_charge.converted then 'Counted as an absent day' else 'Late arrival deduction' end,
            case when v_charge.converted then
              format('You were %s late on %s. That is more than half a working day, so it was counted as an absent day: %s deducted.',
                v_minutes_text, to_char(p_work_date, 'DD Mon YYYY'), v_amount_text)
            else
              format('You were %s late on %s. %s has been deducted.',
                v_minutes_text, to_char(p_work_date, 'DD Mon YYYY'), v_amount_text)
            end,
            '/me/payslip?month=' || public.pay_period_of(p_work_date)
          );

          -- admins: ONE notification per late person (confirmed decision), to every
          -- active org_admin/hr_admin of the employee's organization.
          for v_admin in
            select id from public.profiles
            where organization_id = v_employee.organization_id
              and role in ('org_admin', 'hr_admin')
              and status = 'active'
          loop
            insert into public.notifications (organization_id, profile_id, type, title, body, link)
            values (
              v_employee.organization_id,
              v_admin.id,
              'lateness_deduction_admin',
              case when v_charge.converted then 'Late arrival counted as absence' else 'Late arrival deduction' end,
              case when v_charge.converted then
                format('%s: %s min late on %s, counted as an absent day, %s deducted',
                  v_employee.full_name, v_raw_minutes, to_char(p_work_date, 'DD Mon'), v_amount_text)
              else
                format('%s: %s min late on %s, %s deducted',
                  v_employee.full_name, v_raw_minutes, to_char(p_work_date, 'DD Mon'), v_amount_text)
              end,
              '/admin/payroll/employee/' || v_employee.id
            );
          end loop;
        exception when others then
          raise warning 'run_day_close: lateness notification failed for employee % on %: %',
            v_employee.id, p_work_date, sqlerrm;
        end;
      end if;
    end if;
  end loop;

  -- FR-NOT-04 (skipped for a single-employee re-run, which must not repeat it): one summary notification per organization that had at
  -- least one attendance_days row finalized for this date, sent to every
  -- org_admin/hr_admin in that organization. Grouped by organization_id
  -- rather than computed per-employee above, so the counts reflect the
  -- final state of the date's attendance_days table, including rows
  -- that already existed before this run (e.g. on_leave, or same-day
  -- manual overrides) — a true present/late/absent/on_leave breakdown,
  -- not just what this particular run touched.
  if p_send_summary then
    for v_org in
      select
        ad.organization_id,
        count(*) filter (where ad.status = 'on_time') as present_count,
        count(*) filter (where ad.status = 'late') as late_count,
        count(*) filter (where ad.status = 'absent') as absent_count,
        count(*) filter (where ad.status = 'on_leave') as on_leave_count
      from public.attendance_days ad
      where ad.work_date = p_work_date
      group by ad.organization_id
    loop
      for v_admin in
        select id from public.profiles
        where organization_id = v_org.organization_id
          and role in ('org_admin', 'hr_admin')
          and status = 'active'
      loop
        insert into public.notifications (organization_id, profile_id, type, title, body, link)
        values (
          v_org.organization_id,
          v_admin.id,
          'day_close_summary',
          format('Attendance summary for %s', to_char(p_work_date, 'DD Mon YYYY')),
          format('%s on time, %s late, %s absent, %s on leave.',
            v_org.present_count, v_org.late_count, v_org.absent_count, v_org.on_leave_count),
          '/admin'
        );
      end loop;
    end loop;
  end if;

  return jsonb_build_object(
    'work_date', p_work_date,
    'employees_processed', v_processed,
    'absent_marked', v_absent_marked,
    'on_leave_marked', v_on_leave_marked,
    'deductions_recorded', v_deductions,
    'late_deductions_recorded', v_late_deductions,
    'late_converted_to_absence', v_late_converted,
    'held_night_shift', v_held
  );
end;
$$;

comment on function public.day_close_core(date, uuid, boolean) is
  'The body of the FR-PAY-03 end-of-day job (formerly run_day_close; see its history in the run_day_close comment). p_employee limits the run to one employee and p_send_summary = false skips the FR-NOT-04 admin summary: together they are the safe single-employee re-run that releases a held day after a night-shift rejection (0033).';

revoke all on function public.day_close_core(date, uuid, boolean) from public;
revoke all on function public.day_close_core(date, uuid, boolean) from anon, authenticated;
grant execute on function public.day_close_core(date, uuid, boolean) to service_role;

create or replace function public.run_day_close(p_work_date date default (current_date - 1))
returns jsonb
language sql
security definer
set search_path = public
as $$
  select public.day_close_core(p_work_date, null, true)
$$;

comment on function public.run_day_close(date) is
  'The FR-PAY-03 "automatically at end of each working day" job — a wrapper over day_close_core(date, NULL, true) since 0033. History: 0006 added the FR-NOT-04 summary, 0007 the FR-REP-03 holiday skip, 0008 restored the FR-LV-05 leave exemption 0006 had dropped, 0028 replaced the per-hour lateness formula with the scaled rule and moved the holiday skip into the shared non_deductible_day_reason(), 0033 (Phase 31) moved the body to day_close_core() and added the held day after a pending night shift. Idempotent for deductions/attendance; the end-of-day summary is NOT idempotent — re-running for the same date sends a duplicate summary to every Admin (accepted since 0006). See the WARNING comment at the top of day_close_core() before redefining it.';

revoke all on function public.run_day_close(date) from public;
revoke all on function public.run_day_close(date) from anon, authenticated;
grant execute on function public.run_day_close(date) to service_role;

-- ---------------------------------------------------------------------
-- 10. run_overtime_check() — the 0031 body; ONLY change: the Phase 31 skip at
--     the marked spot. approve_/reject_overtime() — the 0031 bodies; ONLY change:
--     a clear error for a superseded record (diff them).
-- ---------------------------------------------------------------------
create or replace function public.run_overtime_check(
  p_now timestamptz default now(),
  p_org uuid default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today     date := (p_now at time zone 'Africa/Nairobi')::date;
  r           record;
  c           record;
  v_out       timestamptz;
  v_last      record;
  v_minutes   integer;
  v_max_min   integer;
  v_opened    integer := 0;
  v_completed integer := 0;
  v_cancelled integer := 0;
  v_flagged   integer := 0;
  v_rows      integer;
begin
  -- ---- Step A: reconcile open records -----------------------------------
  for r in
    select ot.id, ot.employee_id, ot.counted_from, ot.no_clock_out,
           round(s.overtime_max_hours_per_day * 60)::integer as max_minutes
    from public.overtime_records ot
    join public.organization_settings s on s.organization_id = ot.organization_id
    where ot.status = 'open'
      and (p_org is null or ot.organization_id = p_org)
    order by ot.created_at
    for update of ot
  loop
    -- The first clock-out after counted_from ends the overtime.
    select min(e.client_captured_at) into v_out
    from public.attendance_events e
    where e.employee_id = r.employee_id
      and e.event_type = 'clock_out'
      and e.client_captured_at > r.counted_from
      and e.client_captured_at <= p_now;

    if v_out is not null then
      v_minutes := floor(extract(epoch from (v_out - r.counted_from)) / 60)::integer;
      if v_minutes < 1 then
        update public.overtime_records set status = 'cancelled', ended_at = v_out, minutes_worked = 0
        where id = r.id;
        v_cancelled := v_cancelled + 1;
      else
        update public.overtime_records set status = 'pending', ended_at = v_out, minutes_worked = v_minutes
        where id = r.id;
        v_completed := v_completed + 1;
      end if;
      continue;
    end if;

    select e.event_type, e.client_captured_at into v_last
    from public.attendance_events e
    where e.employee_id = r.employee_id and e.client_captured_at <= p_now
    order by e.client_captured_at desc, e.created_at desc
    limit 1;

    if v_last.event_type = 'clock_out' then
      -- Their latest event is a clock-out, and none is after counted_from, so
      -- they had already left when overtime began.
      update public.overtime_records set status = 'cancelled', minutes_worked = 0
      where id = r.id;
      v_cancelled := v_cancelled + 1;
    elsif not r.no_clock_out and p_now >= r.counted_from + make_interval(mins => r.max_minutes) then
      update public.overtime_records set no_clock_out = true where id = r.id;
      v_flagged := v_flagged + 1;
    end if;
  end loop;

  -- ---- Step B: open new records -----------------------------------------
  -- Candidate date = the date of the MOST RECENT overtime start instant that
  -- has already passed (so a spell running past midnight still belongs to the
  -- evening it began on).
  for c in
    select p.id as employee_id, p.organization_id, p.work_location_id,
           l.overtime_start_time, d.work_date,
           public.overtime_start_instant(d.work_date, l.overtime_start_time) as start_at,
           round(s.overtime_max_hours_per_day * 60)::integer as max_minutes
    from public.profiles p
    join public.work_locations l
      on l.id = p.work_location_id and l.status = 'active' and l.overtime_start_time is not null
    join public.organization_settings s
      on s.organization_id = p.organization_id and s.overtime_rate_per_hour_kes > 0
    cross join lateral (
      select case
        when p_now >= public.overtime_start_instant(v_today, l.overtime_start_time) then v_today
        else v_today - 1
      end as work_date
    ) d
    where p.role = 'employee' and p.status = 'active'
      and (p_org is null or p.organization_id = p_org)
  loop
    -- Latest event must be a clock-in (they are in right now).
    select e.event_type, e.client_captured_at into v_last
    from public.attendance_events e
    where e.employee_id = c.employee_id and e.client_captured_at <= p_now
    order by e.client_captured_at desc, e.created_at desc
    limit 1;

    if v_last.event_type is distinct from 'clock_in' then
      continue;
    end if;
    -- That session must belong to THIS evening: begun no earlier than a day
    -- before the start instant and no later than the daily maximum after it.
    -- (This is what stops one forgotten clock-out from opening a record every
    -- night, and an ordinary morning clock-in from opening last night's.)
    if v_last.client_captured_at <= c.start_at - interval '24 hours'
       or v_last.client_captured_at > c.start_at + make_interval(mins => c.max_minutes) then
      continue;
    end if;
    -- No overtime on public holidays or closure days (shared rule, 0028/0030).
    if public.non_deductible_day_reason(c.employee_id, c.work_date) is not null then
      continue;
    end if;
    -- Phase 31: "night and overtime never pay the same hours" — skip when the
    -- employee has a pending or approved night shift for this date, or this is
    -- the held day after a pending one. (The rest day after an APPROVED shift is
    -- already covered by non_deductible_day_reason() above.)
    if public.night_shift_applied_on(c.employee_id, c.work_date)
       or public.night_shift_hold(c.employee_id, c.work_date) then
      continue;
    end if;

    insert into public.overtime_records
      (organization_id, employee_id, work_location_id, work_date, overtime_start_at, counted_from)
    values
      (c.organization_id, c.employee_id, c.work_location_id, c.work_date, c.start_at,
       greatest(c.start_at, v_last.client_captured_at))
    on conflict (employee_id, work_date) do nothing;
    get diagnostics v_rows = row_count;
    v_opened := v_opened + v_rows;
  end loop;

  return jsonb_build_object('opened', v_opened, 'completed', v_completed,
                            'cancelled', v_cancelled, 'flagged', v_flagged);
end;
$$;

comment on function public.run_overtime_check(timestamptz, uuid) is
  'FR-OTM-03: scheduled detector (pg_cron every 15 minutes, see supabase/cron-setup.sql). Opens a record for anyone still clocked in past their site''s overtime start, completes records when the employee clocks out, cancels false alarms and flags forgotten clock-outs. Idempotent. service_role only: it spans organisations unless p_org is given.';

revoke all on function public.run_overtime_check(timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.run_overtime_check(timestamptz, uuid) to service_role;

create or replace function public.approve_overtime(
  p_record uuid,
  p_end_at timestamptz default null,
  p_reason text default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor   uuid := auth.uid();
  v_org     uuid := public.current_org_id();
  v_row     public.overtime_records%rowtype;
  v_set     public.organization_settings%rowtype;
  v_reason  text := btrim(coalesce(p_reason, ''));
  v_end     timestamptz;
  v_minutes integer;
  v_max     integer;
  v_paid    integer;
  v_amount  numeric;
  v_period  text;
begin
  if v_actor is null or not public.is_org_staff() then
    raise exception 'Only an administrator can approve overtime.';
  end if;

  select * into v_row from public.overtime_records
  where id = p_record and organization_id = v_org for update;
  if not found then
    raise exception 'Overtime record not found.';
  end if;
  if v_row.status = 'superseded' then
    raise exception 'This overtime was replaced by a night shift for the same night, so it cannot be decided.';
  end if;
  if v_row.status not in ('open', 'pending') then
    raise exception 'This overtime record has already been decided.';
  end if;
  if v_row.status = 'open' and not v_row.no_clock_out then
    raise exception 'The employee has not clocked out yet — approve it after they do, or reject it.';
  end if;
  if v_row.no_clock_out and p_end_at is null then
    raise exception 'This record has no clock-out — enter the real end time to approve it.';
  end if;

  if p_end_at is not null then
    if v_reason = '' then
      raise exception 'A reason is required when you correct the end time.';
    end if;
    if p_end_at <= v_row.counted_from then
      raise exception 'The end time must be after overtime started (%).',
        to_char(v_row.counted_from at time zone 'Africa/Nairobi', 'HH24:MI');
    end if;
    if p_end_at > now() then
      raise exception 'The end time cannot be in the future.';
    end if;
    if p_end_at - v_row.counted_from > interval '24 hours' then
      raise exception 'The end time is more than 24 hours after overtime started.';
    end if;
    v_end := p_end_at;
  else
    v_end := v_row.ended_at;
  end if;

  select * into v_set from public.organization_settings where organization_id = v_org;
  if not found or coalesce(v_set.overtime_rate_per_hour_kes, 0) <= 0 then
    raise exception 'Set the overtime rate per hour before approving overtime.';
  end if;

  v_minutes := floor(extract(epoch from (v_end - v_row.counted_from)) / 60)::integer;
  v_max     := round(v_set.overtime_max_hours_per_day * 60)::integer;
  v_paid    := least(v_minutes, v_max);
  if v_paid < 1 then
    raise exception 'There are no overtime minutes to pay — reject this record instead.';
  end if;
  v_amount := public.overtime_calc_amount(v_paid, v_set.overtime_rate_per_hour_kes);
  if v_amount <= 0 then
    raise exception 'That works out to KES 0 at the current rate — reject this record instead.';
  end if;
  v_period := public.pay_period_of(v_row.work_date);

  update public.overtime_records
  set status = 'approved',
      decided_by = v_actor, decided_at = now(),
      decision_reason = nullif(v_reason, ''),
      corrected_end_at = p_end_at,
      paid_minutes = v_paid,
      rate_per_hour = v_set.overtime_rate_per_hour_kes,
      amount = v_amount,
      capped = v_minutes > v_max,
      pay_period = v_period
  where id = p_record;

  insert into public.audit_log (organization_id, actor_id, action, target_table, target_id, reason, metadata)
  values (v_org, v_actor, 'overtime_approved', 'overtime_records', p_record, nullif(v_reason, ''),
          jsonb_build_object('employee_id', v_row.employee_id, 'work_date', v_row.work_date,
                             'pay_period', v_period, 'minutes_worked', v_minutes, 'paid_minutes', v_paid,
                             'capped', v_minutes > v_max, 'rate_per_hour', v_set.overtime_rate_per_hour_kes,
                             'amount', v_amount, 'corrected_end_at', p_end_at,
                             'recorded_end_at', v_row.ended_at));

  return jsonb_build_object('amount', v_amount, 'paid_minutes', v_paid, 'capped', v_minutes > v_max,
                            'pay_period', v_period);
end;
$$;

create or replace function public.reject_overtime(p_record uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor  uuid := auth.uid();
  v_org    uuid := public.current_org_id();
  v_row    public.overtime_records%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if v_actor is null or not public.is_org_staff() then
    raise exception 'Only an administrator can reject overtime.';
  end if;
  if v_reason = '' then
    raise exception 'A reason is required to reject overtime — the employee is told it.';
  end if;

  select * into v_row from public.overtime_records
  where id = p_record and organization_id = v_org for update;
  if not found then
    raise exception 'Overtime record not found.';
  end if;
  if v_row.status = 'superseded' then
    raise exception 'This overtime was replaced by a night shift for the same night, so it cannot be decided.';
  end if;
  if v_row.status not in ('open', 'pending') then
    raise exception 'This overtime record has already been decided.';
  end if;

  update public.overtime_records
  set status = 'rejected', decided_by = v_actor, decided_at = now(), decision_reason = v_reason
  where id = p_record;

  insert into public.audit_log (organization_id, actor_id, action, target_table, target_id, reason, metadata)
  values (v_org, v_actor, 'overtime_rejected', 'overtime_records', p_record, v_reason,
          jsonb_build_object('employee_id', v_row.employee_id, 'work_date', v_row.work_date,
                             'minutes_worked', v_row.minutes_worked));
end;
$$;

grant execute on function public.approve_overtime(uuid, timestamptz, text) to authenticated;
grant execute on function public.reject_overtime(uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- 11. Notifications (SECURITY DEFINER triggers — clients cannot forge them;
--     each swallows its own errors: a notice must never block a pay write)
-- ---------------------------------------------------------------------

-- 11a. A new application. Self-applied: every active org/HR admin is told.
--      Recorded by an admin on someone's behalf: the EMPLOYEE is told instead
--      (the admin who did it needs no notice).
create or replace function public.notify_on_night_shift_applied()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
begin
  if new.applied_by = new.employee_id then
    select full_name into v_name from public.profiles where id = new.employee_id;
    insert into public.notifications (organization_id, profile_id, type, title, body, link)
    select new.organization_id, p.id, 'night_shift_applied',
           'Night shift application',
           format('%s applied for a night shift on %s.%s',
                  coalesce(v_name, 'An employee'),
                  to_char(new.shift_date, 'FMDD Mon'),
                  case when new.note is null then ''
                       else ' Note: ' || public.notification_snippet(new.note, 100) end),
           '/admin/night-shifts'
    from public.profiles p
    where p.organization_id = new.organization_id
      and p.role in ('org_admin', 'hr_admin')
      and p.status = 'active';
  else
    insert into public.notifications (organization_id, profile_id, type, title, body, link)
    values (new.organization_id, new.employee_id, 'night_shift_applied',
            'Night shift recorded for you',
            format('An administrator recorded a night shift for you on %s. It will be approved after the shift.',
                   to_char(new.shift_date, 'FMDD Mon')),
            '/me/night-shifts');
  end if;
  return new;
exception when others then
  raise warning 'notify_on_night_shift_applied failed for night shift %: %', new.id, sqlerrm;
  return new;
end;
$$;

drop trigger if exists night_shifts_notify_applied on public.night_shifts;
create trigger night_shifts_notify_applied
  after insert on public.night_shifts
  for each row when (new.status = 'pending')
  execute function public.notify_on_night_shift_applied();

-- 11b. Employee: approved.
create or replace function public.notify_on_night_shift_approved()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.notifications (organization_id, profile_id, type, title, body, link)
  values (
    new.organization_id, new.employee_id, 'night_shift_approved', 'Night shift approved',
    format('Your night shift on %s was approved: %s added to your %s pay. The following day (%s) is a rest day.',
           to_char(new.shift_date, 'FMDD Mon'),
           public.format_kes(new.amount),
           to_char(new.shift_date, 'FMMonth'),
           to_char(new.shift_date + 1, 'FMDD Mon')),
    '/me/payslip?month=' || new.pay_period
  );
  return new;
exception when others then
  raise warning 'notify_on_night_shift_approved failed for night shift %: %', new.id, sqlerrm;
  return new;
end;
$$;

drop trigger if exists night_shifts_notify_approved on public.night_shifts;
create trigger night_shifts_notify_approved
  after update on public.night_shifts
  for each row
  when (old.status = 'pending' and new.status = 'approved')
  execute function public.notify_on_night_shift_approved();

-- 11c. Employee: rejected.
create or replace function public.notify_on_night_shift_rejected()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.notifications (organization_id, profile_id, type, title, body, link)
  values (
    new.organization_id, new.employee_id, 'night_shift_rejected', 'Night shift not approved',
    format('Your night shift on %s was not approved: %s',
           to_char(new.shift_date, 'FMDD Mon'),
           public.notification_snippet(new.decision_reason, 100)),
    '/me/night-shifts'
  );
  return new;
exception when others then
  raise warning 'notify_on_night_shift_rejected failed for night shift %: %', new.id, sqlerrm;
  return new;
end;
$$;

drop trigger if exists night_shifts_notify_rejected on public.night_shifts;
create trigger night_shifts_notify_rejected
  after update on public.night_shifts
  for each row
  when (old.status = 'pending' and new.status = 'rejected')
  execute function public.notify_on_night_shift_rejected();

-- 11d. Employee: reversed.
create or replace function public.notify_on_night_shift_reversed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.notifications (organization_id, profile_id, type, title, body, link)
  values (
    new.organization_id, new.employee_id, 'night_shift_reversed', 'Night shift reversed',
    format('The %s night shift pay for %s was reversed%s.',
           public.format_kes(new.amount),
           to_char(new.shift_date, 'FMDD Mon'),
           case when coalesce(btrim(new.reversed_reason), '') = '' then ''
                else ': ' || public.notification_snippet(new.reversed_reason) end),
    '/me/payslip?month=' || new.pay_period
  );
  return new;
exception when others then
  raise warning 'notify_on_night_shift_reversed failed for night shift %: %', new.id, sqlerrm;
  return new;
end;
$$;

drop trigger if exists night_shifts_notify_reversed on public.night_shifts;
create trigger night_shifts_notify_reversed
  after update on public.night_shifts
  for each row
  when (old.is_reversed = false and new.is_reversed = true)
  execute function public.notify_on_night_shift_reversed();

-- Trigger functions are never called directly; keep them off the API surface.
revoke execute on function public.night_shifts_guard() from public, anon, authenticated;
revoke execute on function public.guard_night_shift_closed_period() from public, anon, authenticated;
revoke execute on function public.notify_on_night_shift_applied() from public, anon, authenticated;
revoke execute on function public.notify_on_night_shift_approved() from public, anon, authenticated;
revoke execute on function public.notify_on_night_shift_rejected() from public, anon, authenticated;
revoke execute on function public.notify_on_night_shift_reversed() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 12. Snapshot carries night shifts (FR-NSH-08 + Phase 19 immutability)
-- ---------------------------------------------------------------------
alter table public.pay_period_entries
  add column total_night_shift numeric(12, 2) not null default 0,
  add column night_shift_count integer        not null default 0,
  add column night_shift_lines jsonb          not null default '[]'::jsonb;

comment on column public.pay_period_entries.total_night_shift is
  'Phase 31: sum of approved, non-reversed night shifts in the period. net_pay = base_salary + total_bonuses + total_overtime + total_night_shift - total_deductions. Periods closed before Phase 31 hold 0.';

-- close_pay_period() — the 0031 body; ONLY additions: the night-shift lateral
-- join, the night term in net_pay and the employee filter, and total_night_shift
-- in the audit entry and the result. (Diff it against 0031.)
create or replace function public.close_pay_period(p_period text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org      uuid := public.current_org_id();
  v_actor    uuid := auth.uid();
  v_row      public.pay_periods%rowtype;
  v_start    date;
  v_end      date;
  v_count    integer;
  v_total    numeric;
  v_bonuses  numeric;
  v_overtime numeric;
  v_night    numeric;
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
     total_bonuses, bonus_count, bonus_lines,
     total_overtime, overtime_count, overtime_lines,
     total_night_shift, night_shift_count, night_shift_lines, net_pay)
  select
    v_row.id, v_org, e.id, p_period, e.base_salary,
    coalesce(d.total, 0), coalesce(d.n, 0), coalesce(d.lines, '[]'::jsonb),
    coalesce(b.total, 0), coalesce(b.n, 0), coalesce(b.lines, '[]'::jsonb),
    coalesce(o.total, 0), coalesce(o.n, 0), coalesce(o.lines, '[]'::jsonb),
    coalesce(ns.total, 0), coalesce(ns.n, 0), coalesce(ns.lines, '[]'::jsonb),
    case when e.base_salary is null then null
         else e.base_salary + coalesce(b.total, 0) + coalesce(o.total, 0) + coalesce(ns.total, 0) - coalesce(d.total, 0) end
  from public.profiles e
  left join lateral (
    select sum(x.amount) as total, count(*)::integer as n,
           jsonb_agg(jsonb_build_object(
             'id', x.id, 'work_date', x.work_date, 'type', x.deduction_type,
             'amount', x.amount, 'reason', x.adjustment_reason,
             'hours_late', x.hours_late,
             'late_minutes', x.late_minutes,
             'converted_from_lateness', x.converted_from_lateness) order by x.work_date, x.created_at) as lines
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
  left join lateral (
    select sum(z.amount) as total, count(*)::integer as n,
           jsonb_agg(jsonb_build_object(
             'id', z.id, 'work_date', z.work_date, 'minutes', z.paid_minutes,
             'amount', z.amount, 'capped', z.capped,
             'rate_per_hour', z.rate_per_hour) order by z.work_date, z.created_at) as lines
    from public.overtime_records z
    where z.employee_id = e.id and z.status = 'approved' and z.is_reversed = false
      and z.pay_period = p_period
  ) o on true
  left join lateral (
    select sum(w.amount) as total, count(*)::integer as n,
           jsonb_agg(jsonb_build_object(
             'id', w.id, 'work_date', w.shift_date, 'amount', w.amount) order by w.shift_date, w.created_at) as lines
    from public.night_shifts w
    where w.employee_id = e.id and w.status = 'approved' and w.is_reversed = false
      and w.pay_period = p_period
  ) ns on true
  where e.organization_id = v_org and e.role = 'employee'
    and (e.base_salary is not null or d.n > 0 or b.n > 0 or o.n > 0 or ns.n > 0)
  on conflict (pay_period_id, employee_id) do nothing;

  select count(*), coalesce(sum(total_deductions), 0), coalesce(sum(total_bonuses), 0),
         coalesce(sum(total_overtime), 0), coalesce(sum(total_night_shift), 0)
  into v_count, v_total, v_bonuses, v_overtime, v_night
  from public.pay_period_entries where pay_period_id = v_row.id;

  update public.pay_periods
  set status = 'closed', closed_at = now(), closed_by = v_actor
  where id = v_row.id;

  insert into public.audit_log (organization_id, actor_id, action, target_table, target_id, metadata)
  values (v_org, v_actor, 'pay_period_closed', 'pay_periods', v_row.id,
          jsonb_build_object('period', p_period, 'employees', v_count,
                             'total_deductions', v_total, 'total_bonuses', v_bonuses,
                             'total_overtime', v_overtime, 'total_night_shift', v_night));

  return jsonb_build_object('period', p_period, 'employees', v_count,
                            'total_deductions', v_total, 'total_bonuses', v_bonuses,
                            'total_overtime', v_overtime, 'total_night_shift', v_night);
end;
$$;


-- notify_on_pay_period_closed() — the 0031 body; ONLY addition: a night-shift
-- segment when the employee has night shifts that month (unchanged text
-- otherwise, so the summary still adds up to the net figure it quotes).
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
    format('%s: +%s bonuses%s, -%s deductions%s.',
      v_label,
      public.format_kes(e.total_bonuses),
      case when e.total_overtime > 0 then ', +' || public.format_kes(e.total_overtime) || ' overtime' else '' end
        || case when e.total_night_shift > 0 then ', +' || public.format_kes(e.total_night_shift) || ' night shifts' else '' end,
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

