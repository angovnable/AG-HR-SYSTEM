-- 0028_scaled_lateness_deduction.sql
-- Phase 28A — Scaled lateness deduction: backend rule engine (FR-LAT-01 .. FR-LAT-08,
-- replaces FR-PAY-02). No UI in this migration; see docs/phase-28a-scaled-lateness.md.
--
-- What this migration does, in order:
--   1. organization_settings: first-block length + first-block amount (per org).
--      The per-minute rate is DERIVED (amount / length) and never stored.
--      late_deduction_rate_kes_per_hour is left in place but is no longer read by SQL.
--   2. deductions: each row stores the rule it was charged under (raw minutes,
--      block length, block amount, converted flag) so a later settings change can
--      never reinterpret an old row.
--   3. notifications_type_check restated IN FULL (0025 list + 'lateness_deduction_admin').
--   4. calc_lateness_charge(): the one SQL implementation of the formula + daily cap.
--   5. non_deductible_day_reason() / is_non_deductible_day(): the shared
--      "is this a non-deductible day for this employee?" rule. Holidays only for now.
--   6. notify_on_deduction_insert() redefined to stand down for lateness rows,
--      because run_day_close() now writes the (richer) employee notice itself.
--   7. run_day_close() redefined. READ THE WARNING INSIDE ITS BODY.
--
-- The rule (guide, Phase 28):
--   * minutes are measured from the OFFICIAL START TIME (attendance_days
--     .late_minutes_since_start); grace only decides whether the day is 'late'.
--   * 1 .. block length  -> flat first-block amount
--   * > block length     -> round(minutes * amount / block length) to the nearest shilling
--   * if that amount > half the daily wage (base salary / working_days_per_month),
--     charge ONE full absent day instead (never both). The attendance row stays 'late'.

-- ---------------------------------------------------------------------
-- 1. Organisation settings
-- ---------------------------------------------------------------------
alter table public.organization_settings
  add column late_first_block_minutes integer not null default 30,
  add column late_first_block_amount_kes numeric(10, 2) not null default 50,
  add constraint organization_settings_late_first_block_minutes_check
    check (late_first_block_minutes between 1 and 480),
  add constraint organization_settings_late_first_block_amount_check
    check (late_first_block_amount_kes >= 0);

comment on column public.organization_settings.late_first_block_minutes is
  'FR-LAT-01: length of the flat first lateness block (default 30). The per-minute rate after it is late_first_block_amount_kes / late_first_block_minutes — derived, never stored.';
comment on column public.organization_settings.late_first_block_amount_kes is
  'FR-LAT-01: flat KES charged for 1..late_first_block_minutes minutes late (default 50).';
comment on column public.organization_settings.late_deduction_rate_kes_per_hour is
  'DEPRECATED by 0028 (Phase 28A): the per-hour FR-PAY-02 rate. No SQL reads it any more; replaced by late_first_block_minutes / late_first_block_amount_kes. Left in place so the existing settings screen keeps working until Phase 28B replaces it.';

-- ---------------------------------------------------------------------
-- 2. Rule snapshot on each deduction row
-- ---------------------------------------------------------------------
alter table public.deductions
  add column late_minutes integer,
  add column rule_block_minutes integer,
  add column rule_block_amount_kes numeric(10, 2),
  add column converted_from_lateness boolean not null default false,
  add constraint deductions_late_minutes_check check (late_minutes is null or late_minutes > 0),
  add constraint deductions_rule_block_minutes_check check (rule_block_minutes is null or rule_block_minutes > 0),
  add constraint deductions_rule_block_amount_check check (rule_block_amount_kes is null or rule_block_amount_kes >= 0),
  -- the snapshot is all-or-nothing, and a converted row is always typed 'absent'
  add constraint deductions_lateness_rule_complete check (
    (late_minutes is null and rule_block_minutes is null and rule_block_amount_kes is null and not converted_from_lateness)
    or (late_minutes is not null and rule_block_minutes is not null and rule_block_amount_kes is not null)
  ),
  add constraint deductions_converted_is_absent check (not converted_from_lateness or deduction_type = 'absent');

comment on column public.deductions.late_minutes is
  'FR-LAT-07: raw minutes late (from the official start time) that this row was charged for. NULL on rows written before Phase 28 and on plain absences / manual rows.';
comment on column public.deductions.rule_block_minutes is
  'FR-LAT-07: first-block length in force when the row was written. Never rewritten when settings change.';
comment on column public.deductions.rule_block_amount_kes is
  'FR-LAT-07: first-block amount in force when the row was written. Never rewritten when settings change.';
comment on column public.deductions.converted_from_lateness is
  'FR-LAT-04: true when lateness exceeded half the daily wage and was charged as a full absent day instead (deduction_type = ''absent''). The attendance_days row stays ''late''.';

-- ---------------------------------------------------------------------
-- 3. Notification types — FULL list restated (0006, 0012, 0018, 0021, 0023, 0025
--    each redefined this constraint; 0025 is the latest). Only addition:
--    'lateness_deduction_admin'. The employee notice reuses 'deduction_applied'.
-- ---------------------------------------------------------------------
alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type in (
    'deduction_applied', 'leave_reviewed', 'leave_pending', 'day_close_summary',
    'document_expiring', 'contract_expiring', 'new_message', 'pay_period_blocked',
    'bonus_awarded', 'bonus_reversed', 'deduction_reversed', 'pay_summary',
    'payslip_ready',
    'lateness_deduction_admin'
  ));

-- ---------------------------------------------------------------------
-- 4. calc_lateness_charge — the formula and the daily cap, in one place.
--    Pure and immutable. Mirrors calculateLatenessDeduction() in
--    src/lib/payroll/deductions.ts — change both together.
-- ---------------------------------------------------------------------
create or replace function public.calc_lateness_charge(
  p_minutes_late   integer,
  p_block_minutes  integer,
  p_block_amount   numeric,
  p_daily_wage     numeric default null,
  out charge_amount    numeric,   -- what is actually charged (lateness amount, or the daily wage if converted)
  out lateness_amount  numeric,   -- what lateness alone would have cost, before the cap
  out converted        boolean    -- true: charge a full absent day instead
)
language plpgsql
immutable
as $$
begin
  if p_block_minutes is null or p_block_minutes <= 0 then
    raise exception 'calc_lateness_charge: first-block length must be positive (got %)', p_block_minutes;
  end if;
  if p_block_amount is null or p_block_amount < 0 then
    raise exception 'calc_lateness_charge: first-block amount must be >= 0 (got %)', p_block_amount;
  end if;

  if coalesce(p_minutes_late, 0) <= 0 then
    lateness_amount := 0; charge_amount := 0; converted := false;
    return;
  end if;

  if p_minutes_late <= p_block_minutes then
    lateness_amount := p_block_amount;                                   -- flat first block
  else
    lateness_amount := round(p_minutes_late::numeric * p_block_amount / p_block_minutes);  -- nearest shilling
  end if;

  -- Daily cap (FR-LAT-03): strictly more than half a day becomes a full absent day.
  if p_daily_wage is not null and lateness_amount * 2 > p_daily_wage then
    converted := true;
    charge_amount := p_daily_wage;
  else
    converted := false;
    charge_amount := lateness_amount;
  end if;
end;
$$;

comment on function public.calc_lateness_charge(integer, integer, numeric, numeric) is
  'FR-LAT-02/03: scaled lateness charge. 1..block minutes = flat block amount; beyond = round(minutes * amount / block); if that exceeds half of p_daily_wage the day is charged as a full absent day (converted = true, charge_amount = p_daily_wage). p_daily_wage NULL = no cap. Pure; mirrored by calculateLatenessDeduction() in deductions.ts.';

revoke all on function public.calc_lateness_charge(integer, integer, numeric, numeric) from public, anon, authenticated;
grant execute on function public.calc_lateness_charge(integer, integer, numeric, numeric) to service_role;

-- ---------------------------------------------------------------------
-- 5. Shared "is this a non-deductible day for this employee?" rule.
--    Used by run_day_close() today. Phase 29 (closures), Phase 30 (overtime job)
--    and Phase 31 (post-night-shift) must extend THIS function, not add copies.
--    Returns the reason (so callers can log/label it) or NULL when the day is a
--    normal deductible day. The day-of-week check ("not a working day") is
--    deliberately NOT here: it is an organisation work-week rule, not a
--    per-employee exemption, and run_day_close() keeps it inline.
--
--    SECURITY DEFINER because it reads public_holidays across callers; execute is
--    limited to service_role (day-close/cron/overtime job). SECURITY DEFINER
--    functions such as record_clock_event() can still call it.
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

  -- 1. Public holiday (FR-REP-03) — behaviour identical to the inline check
  --    run_day_close() carried in 0007/0008.
  if exists (
    select 1 from public.public_holidays
    where organization_id = v_org and holiday_date = p_work_date
  ) then
    return 'public_holiday';
  end if;

  -- EXTENSION POINT (Phase 29): company closure day charged against annual leave
  --   -> return 'closure_day' when p_work_date falls in a closure that covers
  --      this employee (and the employee is not exempted).
  -- EXTENSION POINT (Phase 31): day after an approved night shift
  --   -> return 'post_night_shift'. Note guide judgement call #11: while the
  --      shift is still pending the deduction is HELD, not skipped; that needs a
  --      third outcome, so extend the return type deliberately rather than
  --      overloading NULL.

  return null;
end;
$$;

create or replace function public.is_non_deductible_day(p_employee_id uuid, p_work_date date)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.non_deductible_day_reason(p_employee_id, p_work_date) is not null;
$$;

comment on function public.non_deductible_day_reason(uuid, date) is
  'Phase 28A: the single "is this a non-deductible day for this employee?" rule. Today: public holidays only (no behaviour change from 0007/0008). Phase 29 (closure days) and Phase 31 (post night shift) extend it at the marked extension points. NULL = normal deductible day.';
comment on function public.is_non_deductible_day(uuid, date) is
  'Phase 28A: boolean wrapper over non_deductible_day_reason().';

revoke all on function public.non_deductible_day_reason(uuid, date) from public, anon, authenticated;
revoke all on function public.is_non_deductible_day(uuid, date) from public, anon, authenticated;
grant execute on function public.non_deductible_day_reason(uuid, date) to service_role;
grant execute on function public.is_non_deductible_day(uuid, date) to service_role;

-- ---------------------------------------------------------------------
-- 6. notify_on_deduction_insert — redefined from 0023. IDENTICAL except one new
--    early return: rows carrying the Phase 28 rule snapshot (late_minutes not null)
--    are announced by run_day_close() itself, with minutes and the "counted as an
--    absent day" wording, so the trigger must not send a second notice. Plain
--    absences and manual rows behave exactly as before.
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
  -- Phase 28A: lateness rows are notified by run_day_close().
  if new.late_minutes is not null then
    return new;
  end if;

  -- A zero-amount row has nothing to tell the employee (0023).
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
-- 7. run_day_close() — body below is 0008's, with these and only these changes:
--      (a) holiday skip now calls public.non_deductible_day_reason()
--      (b) the 'late' branch uses calc_lateness_charge(), the daily cap, the rule
--          snapshot columns, and writes employee + per-person admin notifications
--      (c) variables v_hours_late removed; v_charge/v_new_id/... added
--      (d) return object gains two counters
--    Everything else (work-week skip, leave exemption, absent branch, the
--    FR-NOT-04 summary pass, grants) is unchanged.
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
  v_org           record;
  v_admin         record;
begin
  -- ***********************************************************************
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
  --      snapshot columns, and the employee + per-person admin notices.
  -- Regression tests: supabase/tests/phase28a_day_close_regression.test.sql
  -- ***********************************************************************

  for v_employee in
    select p.*
    from public.profiles p
    where p.role = 'employee' and p.status = 'active' and p.work_location_id is not null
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

  -- FR-NOT-04: one summary notification per organization that had at
  -- least one attendance_days row finalized for this date, sent to every
  -- org_admin/hr_admin in that organization. Grouped by organization_id
  -- rather than computed per-employee above, so the counts reflect the
  -- final state of the date's attendance_days table, including rows
  -- that already existed before this run (e.g. on_leave, or same-day
  -- manual overrides) — a true present/late/absent/on_leave breakdown,
  -- not just what this particular run touched.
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

  return jsonb_build_object(
    'work_date', p_work_date,
    'employees_processed', v_processed,
    'absent_marked', v_absent_marked,
    'on_leave_marked', v_on_leave_marked,
    'deductions_recorded', v_deductions,
    'late_deductions_recorded', v_late_deductions,
    'late_converted_to_absence', v_late_converted
  );
end;
$$;

comment on function public.run_day_close(date) is
  'The FR-PAY-03 "automatically at end of each working day" job. History: 0006 added the FR-NOT-04 summary, 0007 the FR-REP-03 holiday skip, 0008 restored the FR-LV-05 leave exemption 0006 had dropped, 0028 (Phase 28A) replaced the per-hour lateness formula with the scaled rule (calc_lateness_charge: flat first block, then per minute, capped at half a daily wage -> full absent day), moved the holiday skip into the shared public.non_deductible_day_reason(), and made day-close write the lateness notices (employee + one per person to each admin). Idempotent for deductions/attendance (a day that already has a late/absent row is left alone; lateness notices are sent only when a row is actually inserted); the end-of-day summary is NOT idempotent — re-running for the same date sends a duplicate summary to every Admin (accepted since 0006). See the WARNING comment at the top of the body before redefining it again.';

revoke all on function public.run_day_close(date) from public;
revoke all on function public.run_day_close(date) from authenticated;
grant execute on function public.run_day_close(date) to service_role;
-- Re-grant service_role-only access, same as every earlier redefinition —
-- kept explicit every time rather than assumed carried over.
