-- 0031_overtime.sql
-- Phase 30 — Overtime (FR-OTM-01 .. FR-OTM-10)
--
-- When staff are still clocked in past an admin-set time, the admin is told,
-- approves the overtime, and it is paid at ONE flat hourly rate on the payslip.
--
--   net = base + bonuses + overtime - deductions
--
-- What this migration does, in order:
--   1. Settings: work_locations.overtime_start_time (per site; NULL = no
--      overtime at that site), organization_settings.overtime_rate_per_hour_kes
--      (0 = overtime is off) and overtime_max_hours_per_day (default 6).
--   2. notifications_type_check restated IN FULL (0030 list + 4 overtime types).
--   3. overtime_records: an append-only ledger. Clients have NO write policy;
--      every change goes through the SECURITY DEFINER functions below, which
--      validate, write the row AND its audit_log entry in one transaction.
--      A freeze trigger and a closed-period guard back that up (bonus pattern).
--   4. Pure helpers: overtime_calc_amount() (mirrored by calculateOvertimePay()
--      in src/lib/overtime/calc.ts - change both together), overtime_start_instant(),
--      overtime_duration_text().
--   5. run_overtime_check(): the scheduled detector (pg_cron, every 15 min).
--   6. approve_overtime() / reject_overtime() / reverse_overtime().
--   7. update_overtime_settings() / set_location_overtime_start(): audited writers.
--   8. Notification triggers (admin: still clocked in; employee: approved /
--      rejected / reversed).
--   9. Pay-period snapshot carries overtime; close_pay_period() redefined from
--      the 0029 body and notify_on_pay_period_closed() from the 0023 body.
--
-- The rule (guide, Phase 30):
--   * A scheduled job finds employees who are clocked in, have not clocked out
--     and have passed their site's overtime start time. It opens ONE record and
--     notifies the admins ("Jane is still clocked in past 21:00").
--   * When the employee clocks out the record is completed with the time worked
--     past the start; the admin approves (optionally correcting the end time,
--     with a reason) or rejects (with a reason).
--   * Pay = minutes past the start x (rate / 60), rounded to the nearest
--     shilling. Minutes are whole minutes (a part-minute is not paid).
--   * No overtime on public holidays or company closure days: the job asks the
--     shared non_deductible_day_reason() (0028/0030), never its own copy.
--   * Forgotten clock-outs: a record still open when counted-from + the daily
--     maximum has passed is flagged 'no clock-out' and can only be approved
--     with a real end time. Paid minutes are always capped at the daily maximum.
--   * Closed period: approving or reversing in a closed pay period is refused
--     (same as bonuses); the admin must reopen the period (audited).
--
-- Judgement calls (change at sign-off if you disagree):
--   1. The pay period is the month of the overtime DATE (the date the overtime
--      start falls on), not the month of approval. This matches deductions and
--      the guide's night-shift decision. Approving a September record in
--      October while September is still open pays into September.
--   2. One record per employee per date. A second spell the same night is not
--      tracked separately; the admin can correct the end time when approving.
--   3. If the employee clocked in AFTER the overtime start time, pay counts from
--      their clock-in (counted_from), not from the start time: they are not paid
--      for time they were not there.
--   4. Overtime on a non-working weekday (e.g. a Sunday) is still opened: time
--      worked is time worked. The admin decides.
--   5. 'cancelled' (system only): the employee turned out to have left before
--      the overtime start time (a late-synced offline clock-out), or worked
--      under a minute. No notification, no pay.
--   6. A reversal notifies the employee ('overtime_reversed' - a fourth type
--      beyond the three the guide lists, mirroring 'bonus_reversed').
--
-- EXTENSION POINT (Phase 31): where the job opens a record, skip the employee
-- when a pending/approved night shift exists for the date; and supersede an
-- existing record when one is applied for. Look for "PHASE 31" below.

-- ---------------------------------------------------------------------
-- 1. Settings
-- ---------------------------------------------------------------------
alter table public.work_locations
  add column overtime_start_time time;

comment on column public.work_locations.overtime_start_time is
  'FR-OTM-01: the exact local (Africa/Nairobi) time after which time worked at this site counts as overtime, e.g. 21:00. NULL = no overtime at this site.';

alter table public.organization_settings
  add column overtime_rate_per_hour_kes numeric(10, 2) not null default 0,
  add column overtime_max_hours_per_day numeric(4, 1) not null default 6,
  add constraint organization_settings_overtime_rate_check
    check (overtime_rate_per_hour_kes >= 0),
  add constraint organization_settings_overtime_max_hours_check
    check (overtime_max_hours_per_day > 0 and overtime_max_hours_per_day <= 12);

comment on column public.organization_settings.overtime_rate_per_hour_kes is
  'FR-OTM-02: ONE flat overtime rate per hour for everyone. 0 = overtime is switched off (the detector opens nothing). Pay = minutes x rate / 60, rounded to the nearest shilling.';
comment on column public.organization_settings.overtime_max_hours_per_day is
  'FR-OTM-07: ceiling on PAID overtime hours per employee per day (default 6). Also the cut-off after which an unclosed record is flagged "no clock-out".';

-- The detector reads the latest events per employee every 15 minutes.
create index if not exists attendance_events_employee_captured_idx
  on public.attendance_events (employee_id, client_captured_at desc);

-- ---------------------------------------------------------------------
-- 2. Notification types — FULL list restated (0030 is the latest).
--    Additions: overtime_pending (to admins), overtime_approved,
--    overtime_rejected, overtime_reversed (to the employee).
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
    'overtime_pending', 'overtime_approved', 'overtime_rejected', 'overtime_reversed'
  ));

-- ---------------------------------------------------------------------
-- 3. overtime_records
-- ---------------------------------------------------------------------
create table public.overtime_records (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references public.organizations (id),
  employee_id       uuid not null references public.profiles (id),
  work_location_id  uuid not null references public.work_locations (id),
  -- The Africa/Nairobi date the overtime start instant falls on.
  work_date         date not null,
  -- The admin-set start instant for that date, and the instant pay is counted
  -- from (the later of that and the open clock-in).
  overtime_start_at timestamptz not null,
  counted_from      timestamptz not null,
  -- Set when the clock-out is found; NULL while the employee is still in.
  ended_at          timestamptz,
  minutes_worked    integer check (minutes_worked is null or minutes_worked >= 0),
  no_clock_out      boolean not null default false,
  status            text not null default 'open'
                    check (status in ('open', 'pending', 'approved', 'rejected', 'cancelled')),

  -- Decision (approve / reject)
  decided_by        uuid references public.profiles (id),
  decided_at        timestamptz,
  decision_reason   text,
  corrected_end_at  timestamptz,

  -- Payment, frozen at approval (a later rate change never reinterprets it)
  paid_minutes      integer check (paid_minutes is null or paid_minutes > 0),
  rate_per_hour     numeric(10, 2) check (rate_per_hour is null or rate_per_hour > 0),
  amount            numeric(12, 2) check (amount is null or amount > 0),
  capped            boolean not null default false,
  pay_period        text check (pay_period is null or pay_period ~ '^\d{4}-(0[1-9]|1[0-2])$'),

  -- Reversal (approved records only)
  is_reversed       boolean not null default false,
  reversed_reason   text,
  reversed_by       uuid references public.profiles (id),
  reversed_at       timestamptz,

  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),

  unique (employee_id, work_date),
  check (counted_from >= overtime_start_at),
  check ((status = 'approved') = (amount is not null and paid_minutes is not null
                                  and rate_per_hour is not null and pay_period is not null)),
  check (status not in ('approved', 'rejected') or (decided_by is not null and decided_at is not null)),
  check (status <> 'rejected' or length(btrim(coalesce(decision_reason, ''))) > 0),
  check (corrected_end_at is null or length(btrim(coalesce(decision_reason, ''))) > 0),
  check (not is_reversed or (status = 'approved' and length(btrim(coalesce(reversed_reason, ''))) > 0))
);

comment on table public.overtime_records is
  'FR-OTM-03: append-only overtime ledger, mirrored on bonuses. status: open (employee still clocked in) -> pending (clocked out, awaiting the admin) -> approved | rejected; cancelled = system-only (left before the start time). No client write policy and no delete policy: rows are opened by run_overtime_check() and decided by approve_/reject_/reverse_overtime(), all audited. pay_period is the Nairobi YYYY-MM of work_date.';

create index overtime_records_org_status on public.overtime_records (organization_id, status, work_date desc);
create index overtime_records_employee_period on public.overtime_records (employee_id, pay_period);

create trigger overtime_records_set_updated_at
  before update on public.overtime_records
  for each row execute function public.set_updated_at();

alter table public.overtime_records enable row level security;

create policy "overtime_records_select"
  on public.overtime_records for select to authenticated
  using (
    public.is_super_admin()
    or (organization_id = public.current_org_id() and (employee_id = auth.uid() or public.is_org_staff()))
  );

-- State machine + freeze (belt and braces: there is no client write policy, but
-- definer code and the service role bypass RLS).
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
    if old.status = 'pending' and new.status not in ('pending', 'approved', 'rejected') then
      raise exception 'A completed overtime record can only be approved or rejected.';
    end if;
    if old.no_clock_out and not new.no_clock_out then
      raise exception 'The no-clock-out flag cannot be cleared.';
    end if;
  end if;
  return new;
end;
$$;

create trigger overtime_records_guard
  before update on public.overtime_records
  for each row execute function public.overtime_records_guard();

-- Closed-period guard (FR-OTM-08) — same rule as bonuses: refuse to approve or
-- reverse into a closed pay period.
create or replace function public.guard_overtime_closed_period()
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
    raise exception 'Pay period % is closed — reopen it before approving or reversing overtime in it.', new.pay_period
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger overtime_records_guard_closed_period
  before update on public.overtime_records
  for each row
  when (
    (old.status is distinct from new.status and new.status = 'approved')
    or old.is_reversed is distinct from new.is_reversed
  )
  execute function public.guard_overtime_closed_period();

-- ---------------------------------------------------------------------
-- 4. Pure helpers
-- ---------------------------------------------------------------------

-- Pay for whole minutes at a flat hourly rate, nearest shilling.
-- Mirrors calculateOvertimePay() in src/lib/overtime/calc.ts — change both together.
create or replace function public.overtime_calc_amount(p_minutes integer, p_rate_per_hour numeric)
returns numeric
language sql
immutable
as $$
  select case
    when coalesce(p_minutes, 0) <= 0 or coalesce(p_rate_per_hour, 0) <= 0 then 0::numeric
    else round(p_minutes::numeric * p_rate_per_hour / 60)
  end
$$;

comment on function public.overtime_calc_amount(integer, numeric) is
  'FR-OTM-05: overtime pay = whole minutes x (hourly rate / 60), rounded to the nearest shilling. Pure; mirrored by calculateOvertimePay() in src/lib/overtime/calc.ts.';

-- The instant a local (Nairobi) date + time falls on.
create or replace function public.overtime_start_instant(p_date date, p_time time)
returns timestamptz
language sql
immutable
as $$
  select (p_date + p_time) at time zone 'Africa/Nairobi'
$$;

-- '45 min', '1 hr', '1 hr 30 min', '2 hrs 5 min' — the one duration wording in
-- overtime notices. Mirrors formatMinutes() in src/lib/overtime/calc.ts.
create or replace function public.overtime_duration_text(p_minutes integer)
returns text
language sql
immutable
as $$
  select case
    when coalesce(p_minutes, 0) <= 0 then '0 min'
    when p_minutes < 60 then p_minutes || ' min'
    else (p_minutes / 60) || case when p_minutes / 60 = 1 then ' hr' else ' hrs' end
         || case when p_minutes % 60 = 0 then '' else ' ' || (p_minutes % 60) || ' min' end
  end
$$;

revoke all on function public.overtime_calc_amount(integer, numeric) from public, anon, authenticated;
revoke all on function public.overtime_start_instant(date, time) from public, anon, authenticated;
revoke all on function public.overtime_duration_text(integer) from public, anon, authenticated;
grant execute on function public.overtime_calc_amount(integer, numeric) to service_role;
grant execute on function public.overtime_start_instant(date, time) to service_role;
grant execute on function public.overtime_duration_text(integer) to service_role;

-- ---------------------------------------------------------------------
-- 5. run_overtime_check — the scheduled detector (FR-OTM-03/04/07/09)
--
--    Idempotent and safe to run as often as you like (cron: every 15 minutes).
--    p_now exists so tests can pin the clock; p_org limits it to one
--    organisation (the admin "check now" button passes the caller's own).
--
--    Step A reconciles records that are already open:
--      * the employee clocked out after counted_from  -> pending (or cancelled
--        when under a minute was worked)
--      * their latest event is a clock-out that is NOT after counted_from (a
--        late-synced offline event: they had already left) -> cancelled
--      * still clocked in past counted_from + the daily maximum -> flagged
--        'no clock-out'
--    Step B opens a record for anyone who is clocked in past the start time.
--
--    "Clocked in" = the employee's latest attendance event at or before now
--    is a clock-in. Events are ordered by client_captured_at (the moment of the
--    tap), not created_at, because the offline queue can sync them late.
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
    -- PHASE 31: also skip here when the employee has a pending or approved
    -- night shift for c.work_date ("night and overtime never pay the same hours").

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

-- ---------------------------------------------------------------------
-- 6. approve_overtime / reject_overtime / reverse_overtime
-- ---------------------------------------------------------------------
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

create or replace function public.reverse_overtime(p_record uuid, p_reason text)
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
    raise exception 'Only an administrator can reverse overtime.';
  end if;
  if v_reason = '' then
    raise exception 'A reason is required to reverse overtime.';
  end if;

  select * into v_row from public.overtime_records
  where id = p_record and organization_id = v_org for update;
  if not found then
    raise exception 'Overtime record not found.';
  end if;
  if v_row.status <> 'approved' then
    raise exception 'Only approved overtime can be reversed.';
  end if;
  if v_row.is_reversed then
    raise exception 'This overtime was already reversed.';
  end if;

  update public.overtime_records
  set is_reversed = true, reversed_reason = v_reason, reversed_by = v_actor, reversed_at = now()
  where id = p_record;

  insert into public.audit_log (organization_id, actor_id, action, target_table, target_id, reason, metadata)
  values (v_org, v_actor, 'overtime_reversed', 'overtime_records', p_record, v_reason,
          jsonb_build_object('employee_id', v_row.employee_id, 'work_date', v_row.work_date,
                             'amount', v_row.amount, 'pay_period', v_row.pay_period));
end;
$$;

grant execute on function public.approve_overtime(uuid, timestamptz, text) to authenticated;
grant execute on function public.reject_overtime(uuid, text) to authenticated;
grant execute on function public.reverse_overtime(uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- 7. Audited settings writers (guide: "write an audit_log entry for every
--    admin action" — these two settings change what people are paid)
-- ---------------------------------------------------------------------
create or replace function public.update_overtime_settings(p_rate numeric, p_max_hours numeric)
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
    raise exception 'Only an administrator can change overtime settings.';
  end if;
  if p_rate is null or p_rate < 0 or p_rate > 100000 then
    raise exception 'The hourly rate must be between KES 0 and KES 100,000 (0 switches overtime off).';
  end if;
  if p_max_hours is null or p_max_hours <= 0 or p_max_hours > 12 then
    raise exception 'The daily maximum must be more than 0 and at most 12 hours.';
  end if;

  select * into v_old from public.organization_settings where organization_id = v_org for update;
  if not found then
    raise exception 'Organization settings not found.';
  end if;

  update public.organization_settings
  set overtime_rate_per_hour_kes = round(p_rate, 2),
      overtime_max_hours_per_day = round(p_max_hours, 1)
  where organization_id = v_org;

  insert into public.audit_log (organization_id, actor_id, action, target_table, target_id, metadata)
  values (v_org, v_actor, 'overtime_settings_updated', 'organization_settings', v_old.organization_id,
          jsonb_build_object('rate_before', v_old.overtime_rate_per_hour_kes, 'rate_after', round(p_rate, 2),
                             'max_hours_before', v_old.overtime_max_hours_per_day,
                             'max_hours_after', round(p_max_hours, 1)));
end;
$$;

-- p_time NULL switches overtime off for the site.
create or replace function public.set_location_overtime_start(p_location uuid, p_time time)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_org   uuid := public.current_org_id();
  v_old   public.work_locations%rowtype;
begin
  if v_actor is null or not public.is_org_staff() then
    raise exception 'Only an administrator can change a location''s overtime start time.';
  end if;

  select * into v_old from public.work_locations
  where id = p_location and organization_id = v_org for update;
  if not found then
    raise exception 'Work location not found.';
  end if;

  update public.work_locations
  set overtime_start_time = date_trunc('minute', p_time::interval)::time
  where id = p_location;

  insert into public.audit_log (organization_id, actor_id, action, target_table, target_id, metadata)
  values (v_org, v_actor, 'overtime_start_updated', 'work_locations', p_location,
          jsonb_build_object('before', v_old.overtime_start_time, 'after', p_time));
end;
$$;

grant execute on function public.update_overtime_settings(numeric, numeric) to authenticated;
grant execute on function public.set_location_overtime_start(uuid, time) to authenticated;

-- ---------------------------------------------------------------------
-- 8. Notifications (SECURITY DEFINER triggers — clients cannot forge them;
--    each swallows its own errors: a notice must never block a pay write)
-- ---------------------------------------------------------------------

-- 8a. Admins: someone is still clocked in past the overtime start.
create or replace function public.notify_admins_on_overtime_opened()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
  v_site text;
  v_time text;
begin
  select full_name into v_name from public.profiles where id = new.employee_id;
  select name, to_char(overtime_start_time, 'HH24:MI') into v_site, v_time
  from public.work_locations where id = new.work_location_id;

  insert into public.notifications (organization_id, profile_id, type, title, body, link)
  select new.organization_id, p.id, 'overtime_pending',
         'Overtime: still clocked in',
         format('%s is still clocked in past %s (%s).',
                coalesce(v_name, 'An employee'),
                coalesce(v_time, to_char(new.overtime_start_at at time zone 'Africa/Nairobi', 'HH24:MI')),
                coalesce(v_site, 'work location')),
         '/admin/overtime'
  from public.profiles p
  where p.organization_id = new.organization_id
    and p.role in ('org_admin', 'hr_admin')
    and p.status = 'active';
  return new;
exception when others then
  raise warning 'notify_admins_on_overtime_opened failed for record %: %', new.id, sqlerrm;
  return new;
end;
$$;

drop trigger if exists overtime_records_notify_opened on public.overtime_records;
create trigger overtime_records_notify_opened
  after insert on public.overtime_records
  for each row when (new.status = 'open')
  execute function public.notify_admins_on_overtime_opened();

-- 8b. Employee: approved.
create or replace function public.notify_on_overtime_approved()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.notifications (organization_id, profile_id, type, title, body, link)
  values (
    new.organization_id, new.employee_id, 'overtime_approved', 'Overtime approved',
    format('Your overtime on %s (%s) was approved: %s added to your %s pay.',
           to_char(new.work_date, 'FMDD Mon'),
           public.overtime_duration_text(new.paid_minutes),
           public.format_kes(new.amount),
           to_char(new.work_date, 'FMMonth')),
    '/me/payslip?month=' || new.pay_period
  );
  return new;
exception when others then
  raise warning 'notify_on_overtime_approved failed for record %: %', new.id, sqlerrm;
  return new;
end;
$$;

drop trigger if exists overtime_records_notify_approved on public.overtime_records;
create trigger overtime_records_notify_approved
  after update on public.overtime_records
  for each row
  when (old.status in ('open', 'pending') and new.status = 'approved')
  execute function public.notify_on_overtime_approved();

-- 8c. Employee: rejected.
create or replace function public.notify_on_overtime_rejected()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.notifications (organization_id, profile_id, type, title, body, link)
  values (
    new.organization_id, new.employee_id, 'overtime_rejected', 'Overtime not approved',
    format('Your overtime on %s was not approved: %s',
           to_char(new.work_date, 'FMDD Mon'),
           public.notification_snippet(new.decision_reason, 100)),
    '/me/payslip?month=' || public.pay_period_of(new.work_date)
  );
  return new;
exception when others then
  raise warning 'notify_on_overtime_rejected failed for record %: %', new.id, sqlerrm;
  return new;
end;
$$;

drop trigger if exists overtime_records_notify_rejected on public.overtime_records;
create trigger overtime_records_notify_rejected
  after update on public.overtime_records
  for each row
  when (old.status in ('open', 'pending') and new.status = 'rejected')
  execute function public.notify_on_overtime_rejected();

-- 8d. Employee: reversed.
create or replace function public.notify_on_overtime_reversed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.notifications (organization_id, profile_id, type, title, body, link)
  values (
    new.organization_id, new.employee_id, 'overtime_reversed', 'Overtime reversed',
    format('The %s overtime for %s was reversed%s.',
           public.format_kes(new.amount),
           to_char(new.work_date, 'FMDD Mon'),
           case when coalesce(btrim(new.reversed_reason), '') = '' then ''
                else ': ' || public.notification_snippet(new.reversed_reason) end),
    '/me/payslip?month=' || new.pay_period
  );
  return new;
exception when others then
  raise warning 'notify_on_overtime_reversed failed for record %: %', new.id, sqlerrm;
  return new;
end;
$$;

drop trigger if exists overtime_records_notify_reversed on public.overtime_records;
create trigger overtime_records_notify_reversed
  after update on public.overtime_records
  for each row
  when (old.is_reversed = false and new.is_reversed = true)
  execute function public.notify_on_overtime_reversed();

-- Trigger functions are never called directly; keep them off the API surface.
revoke execute on function public.overtime_records_guard() from public, anon, authenticated;
revoke execute on function public.guard_overtime_closed_period() from public, anon, authenticated;
revoke execute on function public.notify_admins_on_overtime_opened() from public, anon, authenticated;
revoke execute on function public.notify_on_overtime_approved() from public, anon, authenticated;
revoke execute on function public.notify_on_overtime_rejected() from public, anon, authenticated;
revoke execute on function public.notify_on_overtime_reversed() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 9. Snapshot carries overtime (FR-OTM-06 + Phase 19 immutability)
-- ---------------------------------------------------------------------
alter table public.pay_period_entries
  add column total_overtime numeric(12, 2) not null default 0,
  add column overtime_count integer        not null default 0,
  add column overtime_lines jsonb          not null default '[]'::jsonb;

comment on column public.pay_period_entries.total_overtime is
  'Phase 30: sum of approved, non-reversed overtime in the period. net_pay = base_salary + total_bonuses + total_overtime - total_deductions. Periods closed before Phase 30 hold 0.';

-- close_pay_period() — the 0029 body; ONLY additions: the overtime lateral
-- join, the overtime terms in net_pay and the employee filter, and
-- total_overtime in the audit entry and the result. (Diff it against 0029.)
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
     total_overtime, overtime_count, overtime_lines, net_pay)
  select
    v_row.id, v_org, e.id, p_period, e.base_salary,
    coalesce(d.total, 0), coalesce(d.n, 0), coalesce(d.lines, '[]'::jsonb),
    coalesce(b.total, 0), coalesce(b.n, 0), coalesce(b.lines, '[]'::jsonb),
    coalesce(o.total, 0), coalesce(o.n, 0), coalesce(o.lines, '[]'::jsonb),
    case when e.base_salary is null then null
         else e.base_salary + coalesce(b.total, 0) + coalesce(o.total, 0) - coalesce(d.total, 0) end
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
  where e.organization_id = v_org and e.role = 'employee'
    and (e.base_salary is not null or d.n > 0 or b.n > 0 or o.n > 0)
  on conflict (pay_period_id, employee_id) do nothing;

  select count(*), coalesce(sum(total_deductions), 0), coalesce(sum(total_bonuses), 0),
         coalesce(sum(total_overtime), 0)
  into v_count, v_total, v_bonuses, v_overtime
  from public.pay_period_entries where pay_period_id = v_row.id;

  update public.pay_periods
  set status = 'closed', closed_at = now(), closed_by = v_actor
  where id = v_row.id;

  insert into public.audit_log (organization_id, actor_id, action, target_table, target_id, metadata)
  values (v_org, v_actor, 'pay_period_closed', 'pay_periods', v_row.id,
          jsonb_build_object('period', p_period, 'employees', v_count,
                             'total_deductions', v_total, 'total_bonuses', v_bonuses,
                             'total_overtime', v_overtime));

  return jsonb_build_object('period', p_period, 'employees', v_count,
                            'total_deductions', v_total, 'total_bonuses', v_bonuses,
                            'total_overtime', v_overtime);
end;
$$;

-- notify_on_pay_period_closed() — the 0023 body; ONLY addition: an overtime
-- segment when the employee has overtime that month (unchanged text otherwise,
-- so the summary still adds up to the net figure it quotes).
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
      case when e.total_overtime > 0 then ', +' || public.format_kes(e.total_overtime) || ' overtime' else '' end,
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
