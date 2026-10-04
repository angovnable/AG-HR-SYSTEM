-- 0029_holiday_clock_in_and_snapshot_labels.sql
-- Phase 28B: holiday consistency + closed-period payslip labels.
-- Depends on 0028 (non_deductible_day_reason(), deduction rule snapshot columns).
--
-- 1. attendance_days.non_deductible_reason: why a day is exempt from lateness
--    (set at clock-in from the shared 0028 rule). NULL on an ordinary day.
-- 2. record_clock_event() redefined: a first clock-in on a non-deductible day
--    is stored as 'on_time' with 0 minutes (never 'late') and carries the
--    reason; the JSON result gains late_minutes_since_start (raw minutes, used
--    by the live clock-in message) and non_deductible_reason. Everything else
--    is byte-for-byte the 0004 body (diff it).
-- 3. Back-fill: existing system-written holiday rows stored as 'late'
--    are corrected; manual admin overrides are left alone.
-- 4. close_pay_period() redefined (0022 body) ONLY to add late_minutes and
--    converted_from_lateness to each snapshot line, so closed-period payslips
--    can say "converted from lateness". Periods already closed keep the old
--    lines (no such keys) and display as before.
--
-- No notification types are added or changed here; the 0028 constraint stands.

alter table public.attendance_days
  add column non_deductible_reason text;

comment on column public.attendance_days.non_deductible_reason is
  'Phase 28B: set by record_clock_event() when the day was non-deductible for this employee at first clock-in (public_holiday today; closure_day / post_night_shift in later phases). Such days are never ''late'' and are excluded from lateness and attendance-rate summaries. NULL on an ordinary day.';

-- ---------------------------------------------------------------------
-- 2. record_clock_event()
-- ---------------------------------------------------------------------
create or replace function public.record_clock_event(
  p_event_type text,
  p_client_captured_at timestamptz,
  p_latitude double precision,
  p_longitude double precision,
  p_accuracy_meters double precision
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

  insert into public.attendance_events (
    organization_id, employee_id, work_location_id, event_type,
    client_captured_at, latitude, longitude, accuracy_meters, distance_meters
  ) values (
    v_employee.organization_id, v_employee.id, v_location.id, p_event_type,
    p_client_captured_at, p_latitude, p_longitude, p_accuracy_meters, v_distance
  )
  returning id into v_event_id;

  v_status := null;
  v_minutes_late := null;

  if p_event_type = 'clock_in' then
    v_work_date := (p_client_captured_at at time zone 'Africa/Nairobi')::date;
    v_local_time := (p_client_captured_at at time zone 'Africa/Nairobi')::time;

    select * into v_existing_day from public.attendance_days
      where employee_id = v_employee.id and work_date = v_work_date;

    if not found then
      v_raw_late_minutes := greatest(
        0,
        ceil(extract(epoch from (v_local_time - v_location.start_time)) / 60)::int
      );

      -- Phase 28B: ask the shared non-deductible-day rule (0028). On such a
      -- day (public holiday today; closure / post-night-shift later) the
      -- clock-in is recorded but is never 'late': status on_time, no minutes.
      v_reason := public.non_deductible_day_reason(v_employee.id, v_work_date);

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
        p_client_captured_at, v_minutes_late, v_location.id, v_raw_late_minutes,
        v_reason
      );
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
    'non_deductible_reason', v_reason
  );
end;
$$;


-- ---------------------------------------------------------------------
-- 3. Back-fill system-written rows on non-deductible days
-- ---------------------------------------------------------------------
-- Raw minutes are cleared too: nothing may read a holiday clock-in as lateness.
update public.attendance_days a
set non_deductible_reason = public.non_deductible_day_reason(a.employee_id, a.work_date),
    status = case when a.status = 'late' then 'on_time' else a.status end,
    minutes_late = case when a.status = 'late' then 0 else a.minutes_late end,
    late_minutes_since_start = case when a.status = 'late' then 0 else a.late_minutes_since_start end
where a.is_manual_override = false
  and a.first_clock_in_at is not null
  and a.status in ('on_time', 'late')
  and public.non_deductible_day_reason(a.employee_id, a.work_date) is not null;

-- ---------------------------------------------------------------------
-- 4. close_pay_period() — 0022 body, snapshot lines gain two keys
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
