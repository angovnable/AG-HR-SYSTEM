-- 0008_fix_day_close_leave_regression.sql
-- Phase 7 — Regression fix: run_day_close() silently lost its FR-LV-05
-- leave exemption.
--
-- What happened, confirmed against the migration history:
--   - 0005_leave.sql defined run_day_close() with a v_on_leave check: if
--     no attendance_days row exists for the date, it looks for an
--     approved leave_requests row covering that date BEFORE deciding
--     absent vs on_leave, and skips the deduction entirely for on_leave.
--   - 0006_messaging.sql redefined run_day_close() (CREATE OR REPLACE,
--     same signature) to add the FR-NOT-04 end-of-day summary
--     notification. In doing so it was written from an earlier version
--     of the function body and did not carry forward the v_on_leave
--     check or the 'on_leave' insert branch — every "no attendance row
--     found" case goes straight to 'absent' again from this point on.
--   - 0007_reporting.sql redefined run_day_close() again to add the
--     FR-REP-03 public-holiday skip. It built on 0006's (already
--     regressed) body, so the leave check stayed missing.
--   - Net effect: since 0006 shipped, only reviewLeaveRequest()'s
--     retroactive fix-up (in src/lib/leave/actions.ts) still applies
--     FR-LV-05, and only for dates <= today at the moment of approval —
--     it walks back over already-closed attendance_days rows. Leave
--     approved for a future date gets no protection at all: when
--     day-close eventually runs for that date, it has no attendance row,
--     finds no v_on_leave check to consult, and marks the employee
--     'absent' with a deduction, which reviewLeaveRequest() never
--     revisits because it only ran once, at approval time, for
--     already-past dates.
--
-- Fix: redefine run_day_close() one more time (per the append-only
-- migration convention — 0005/0006/0007 are not touched), this time
-- including all three prior additions together in a single correct
-- body: the FR-LV-05 leave exemption (from 0005), the FR-NOT-04 summary
-- (from 0006), and the FR-REP-03 holiday skip (from 0007). No feature
-- behavior changes versus what 0005 + 0006 + 0007 were each individually
-- meant to add — this migration only restores what 0006 dropped.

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
  v_hours_late    integer;
  v_amount        numeric;
  v_processed     integer := 0;
  v_absent_marked integer := 0;
  v_on_leave_marked integer := 0;
  v_deductions    integer := 0;
  v_org           record;
  v_admin         record;
begin
  -- ***********************************************************************
  -- WARNING TO FUTURE EDITORS: if you redefine this function again, you
  -- MUST re-include the leave/holiday checks below — see migration
  -- history in 0005-0008. run_day_close() has now been silently
  -- regressed once already (0006_messaging.sql dropped the FR-LV-05
  -- leave exemption while adding the FR-NOT-04 summary, and the gap
  -- wasn't caught until 0008). Before shipping any further
  -- CREATE OR REPLACE of this function: diff the new body against this
  -- one and confirm every one of the following survives unchanged:
  --   1. the v_on_leave lookup against approved leave_requests, and the
  --      'on_leave' insert branch, for a date with no attendance row;
  --   2. the public_holidays skip (FR-REP-03);
  --   3. the FR-NOT-04 end-of-day summary notification pass.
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

    if exists (
      select 1 from public.public_holidays
      where organization_id = v_employee.organization_id and holiday_date = p_work_date
    ) then
      continue; -- FR-REP-03: declared public holiday/rest day, excluded from absence calculations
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
      -- FR-PAY-02: floor(RAW minutes since official start / 60) full
      -- hours * rate — see late_minutes_since_start's comment (Phase 2)
      -- for why this uses the raw figure, not the grace-adjusted one.
      v_hours_late := floor(coalesce(v_day.late_minutes_since_start, 0) / 60.0);
      v_amount := v_hours_late * v_settings.late_deduction_rate_kes_per_hour;
      insert into public.deductions (
        organization_id, employee_id, work_date, deduction_type, amount, hours_late, attendance_day_id
      ) values (
        v_employee.organization_id, v_employee.id, p_work_date, 'late', v_amount, v_hours_late, v_day.id
      )
      on conflict (employee_id, work_date, deduction_type) where deduction_type in ('late', 'absent') do nothing;
      v_deductions := v_deductions + 1;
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
    'deductions_recorded', v_deductions
  );
end;
$$;

comment on function public.run_day_close(date) is
  'The FR-PAY-03 "automatically at end of each working day" job. Extended in 0006_messaging.sql to also send the FR-NOT-04 end-of-day summary, and in 0007_reporting.sql to also skip declared public_holidays (FR-REP-03) — but 0006''s redefinition silently dropped the FR-LV-05 approved-leave exemption that 0005_leave.sql had added, and 0007 inherited that regression. 0008_fix_day_close_leave_regression.sql restores the leave exemption alongside the summary and holiday-skip additions in one correct body. Idempotent for the deduction/attendance side (ON CONFLICT ... DO NOTHING on the auto-deduction unique index, never re-marks an existing attendance_days row); the summary notification is NOT idempotent — re-running run_day_close() for the same date will send a duplicate summary to every Admin, an accepted tradeoff carried over unchanged from 0006/0007. See the WARNING comment at the top of this function''s body before ever redefining it again.';

revoke all on function public.run_day_close(date) from public;
revoke all on function public.run_day_close(date) from authenticated;
grant execute on function public.run_day_close(date) to service_role;
-- Re-grant service_role-only access, same as every earlier redefinition —
-- kept explicit every time rather than assumed carried over.
