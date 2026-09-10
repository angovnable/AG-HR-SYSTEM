-- 0007_reporting.sql
-- Phase 6 — Reporting & Admin Configuration (FR-REP-01 to FR-REP-04)
--
-- Unlike every earlier phase, most of this one is NOT a schema change:
--   - FR-REP-01 (CSV/Excel export) and FR-REP-02 (attendance trend views)
--     are just new queries/pages over attendance_days, deductions, and
--     profiles — no new tables.
--   - FR-REP-04 (audit trail) needs almost only a *viewer* — audit_log
--     itself, and every insert into it (attendance override in Phase 2,
--     deduction adjust/reversal in Phase 3), already exist. See
--     audit_log's own comment in 0003_attendance.sql.
-- The one real schema gap is FR-REP-03's "public holidays / rest days to
-- be excluded from lateness and absence calculations" (SRS 5.x) — that
-- needs a table AND a change to run_day_close()'s absence logic, below.

-- ---------------------------------------------------------------------
-- public_holidays — FR-REP-03. Organization-scoped, Admin-configurable
-- dates that run_day_close() treats the same way it already treats a
-- non-working day-of-week: skipped entirely, so no absent attendance_days
-- row (and therefore no deduction) is ever created for one.
--
-- Deliberately NOT wired into record_clock_event()'s (Phase 2) on-time/
-- late classification: the SRS names "lateness and absence calculations"
-- together, but the only lateness path is an employee actually clocking
-- in, and nobody clocking in on a declared holiday is the overwhelming
-- real-world case. Treating that edge case (an employee who clocks in
-- anyway on a holiday) as still classified by the normal grace-period
-- rule is a scope call, not a confirmed SRS decision — flag for the
-- Client the same way the leave-types defaults and FR-COM-05 visibility
-- rule were flagged in earlier phases, if this ever comes up in practice.
-- ---------------------------------------------------------------------
create table public.public_holidays (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references public.organizations (id),
  name              text not null,
  holiday_date      date not null,
  created_at        timestamptz not null default now(),

  unique (organization_id, holiday_date)
);

comment on table public.public_holidays is
  'FR-REP-03: Admin-configured dates excluded from run_day_close()''s absence/deduction logic (see that function, redefined below). No update/delete-cascade concerns — deleting a holiday row never retroactively touches attendance_days/deductions rows a past run_day_close() already wrote, only affects future runs for that date.';

alter table public.public_holidays enable row level security;

create policy "public_holidays_select"
  on public.public_holidays
  for select
  to authenticated
  using (public.is_super_admin() or organization_id = public.current_org_id());
  -- Every org member can see the list (useful context on the Employee
  -- side too, e.g. "why wasn't I marked absent"), not just Admins.

create policy "public_holidays_insert"
  on public.public_holidays
  for insert
  to authenticated
  with check (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));

create policy "public_holidays_delete"
  on public.public_holidays
  for delete
  to authenticated
  using (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));
  -- Unlike leave_types (soft-deactivated because leave_requests reference
  -- it), nothing references public_holidays, so a hard delete is safe —
  -- fixing a wrongly-entered date is "remove the row," not "deactivate."
  -- No update policy: same reasoning, delete-and-recreate is simpler than
  -- an edit form for a single-name/single-date row.

-- ---------------------------------------------------------------------
-- run_day_close() — redefined (same signature) to also skip a date that's
-- a declared public holiday, the same way it already skips a date that
-- falls outside working_days_of_week. Everything else is unchanged from
-- 0006_messaging.sql.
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
  v_daily_rate    numeric;
  v_hours_late    integer;
  v_amount        numeric;
  v_processed     integer := 0;
  v_absent_marked integer := 0;
  v_deductions    integer := 0;
  v_org           record;
  v_admin         record;
begin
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
      -- FR-ATT-06's deferred half: no clock-in recorded on a working day
      -- for an employee with a location assigned => Absent.
      insert into public.attendance_days (
        organization_id, employee_id, work_date, status, work_location_id
      ) values (
        v_employee.organization_id, v_employee.id, p_work_date, 'absent', v_employee.work_location_id
      )
      returning * into v_day;
      v_absent_marked := v_absent_marked + 1;
    end if;

    v_processed := v_processed + 1;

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
      -- hours * rate — see late_minutes_since_start's comment above for
      -- why this uses the raw figure, not the grace-adjusted one.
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
    'deductions_recorded', v_deductions
  );
end;
$$;

comment on function public.run_day_close(date) is
  'The FR-PAY-03 "automatically at end of each working day" job. Extended in 0006_messaging.sql to also send the FR-NOT-04 end-of-day summary, and in 0007_reporting.sql to also skip declared public_holidays (FR-REP-03) the same way it already skips a non-working day-of-week. Idempotent for the deduction/attendance side (ON CONFLICT ... DO NOTHING on the auto-deduction unique index, never re-marks an existing attendance_days row); the summary notification is NOT idempotent — re-running run_day_close() for the same date will send a duplicate summary to every Admin. That is an accepted tradeoff of folding the summary into this function rather than tracking "already notified for this date" separately; see supabase/cron-setup.sql for why a missed/duplicate cron run is otherwise treated as a non-issue.';

revoke all on function public.run_day_close(date) from public;
revoke all on function public.run_day_close(date) from authenticated;
grant execute on function public.run_day_close(date) to service_role;
-- Re-grant service_role-only access, same as every earlier redefinition —
-- CREATE OR REPLACE does not preserve grants across a function signature
-- that Postgres treats as "new" in some tooling paths, so this stays
-- explicit every time rather than assumed carried over.
