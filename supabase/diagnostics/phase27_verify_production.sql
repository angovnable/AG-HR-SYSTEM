-- supabase/diagnostics/phase27_verify_production.sql
--
-- Phase 27, Step 1 — "verify production" before and after running 0027.
-- READ-ONLY: every statement is a SELECT. Paste into the Supabase SQL editor
-- (it runs as an admin role, so the figures cover every organisation).
--
-- Run it BEFORE 0027 to confirm the Phase 25 migration (0026) really is applied
-- and that leave_balances() reconciles, and AFTER 0027 to confirm the result.
-- The repo and the live project have drifted before (0009 / 0010), so "it is in
-- the migration file" is not proof.

-- ---------------------------------------------------------------------
-- 1. Is 0026 (Phase 25) applied? Every row should say true.
-- ---------------------------------------------------------------------
select 'leave_allowances table'                 as check, to_regclass('public.leave_allowances') is not null as ok
union all select 'leave_adjustments table',        to_regclass('public.leave_adjustments') is not null
union all select 'leave_types.is_unlimited column', exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'leave_types' and column_name = 'is_unlimited')
union all select 'leave_balances() function',      exists (select 1 from pg_proc where proname = 'leave_balances' and pronamespace = 'public'::regnamespace)
union all select 'balance guard trigger on leave_requests', exists (select 1 from pg_trigger where tgname = 'leave_requests_enforce_balance' and not tgisinternal)
union all select 'add_leave_adjustment() function', exists (select 1 from pg_proc where proname = 'add_leave_adjustment' and pronamespace = 'public'::regnamespace);

-- ---------------------------------------------------------------------
-- 2. Is 0027 (Phase 27) applied? false before it, true after it.
-- ---------------------------------------------------------------------
select 'leave_types.type_key column'  as check, exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'leave_types' and column_name = 'type_key') as ok
union all select 'leave_types_guard trigger', exists (select 1 from pg_trigger where tgname = 'leave_types_guard' and not tgisinternal)
union all select 'leave_balances() returns leave_type_key', exists (select 1 from pg_proc p where p.proname = 'leave_balances' and p.pronamespace = 'public'::regnamespace and 'leave_type_key' = any (p.proargnames));

-- ---------------------------------------------------------------------
-- 3. Leave types per organisation. After 0027: each organisation has exactly
--    Annual, Sick and Emergency active (keys annual / sick / emergency, none
--    unlimited); everything else is inactive.
-- ---------------------------------------------------------------------
select o.name as organisation, lt.name, lt.status, lt.annual_entitlement_days as days, lt.is_unlimited,
       (select count(*) from public.leave_requests lr where lr.leave_type_id = lt.id) as requests_ever,
       (select count(*) from public.leave_requests lr where lr.leave_type_id = lt.id and lr.status = 'pending') as pending_now
from public.leave_types lt
join public.organizations o on o.id = lt.organization_id
order by o.name, lt.status, lt.name;

-- Organisations whose active set is NOT exactly three (expect zero rows after 0027).
select o.name as organisation, count(*) filter (where lt.status = 'active') as active_types
from public.organizations o
left join public.leave_types lt on lt.organization_id = o.id
group by o.id, o.name
having count(*) filter (where lt.status = 'active') <> 3;

-- ---------------------------------------------------------------------
-- 4. Does leave_balances() match the raw requests? Recomputes approved and
--    pending days for the current calendar year (Nairobi) straight from
--    leave_requests and the organisation's working week, and lists every
--    employee / type where leave_balances() disagrees, or where remaining is
--    not allowance + adjustments - approved - pending. EXPECT ZERO ROWS.
--    (/me/leave and the admin report both read leave_balances(), so if this
--    is empty they agree with each other and with the requests.)
-- ---------------------------------------------------------------------
with yr as (
  select extract(year from (now() at time zone 'Africa/Nairobi'))::int as y
),
bal as (
  select b.* from yr, lateral public.leave_balances(yr.y) b
),
indep as (
  select lr.employee_id, lr.leave_type_id,
         sum(case when lr.status = 'approved' then c.n else 0 end) as approved,
         sum(case when lr.status = 'pending'  then c.n else 0 end) as pending
  from yr
  join public.leave_requests lr on lr.status in ('approved', 'pending')
  join public.organization_settings os on os.organization_id = lr.organization_id
  cross join lateral (
    select count(*) as n
    from generate_series(greatest(lr.start_date, make_date(yr.y, 1, 1)),
                         least(lr.end_date,   make_date(yr.y, 12, 31)),
                         interval '1 day') d
    where extract(dow from d)::int = any (os.working_days_of_week)
  ) c
  group by lr.employee_id, lr.leave_type_id
)
select p.full_name, bal.leave_type_name, bal.year,
       bal.approved as fn_approved, coalesce(i.approved, 0) as raw_approved,
       bal.pending  as fn_pending,  coalesce(i.pending, 0)  as raw_pending,
       bal.remaining as fn_remaining,
       bal.allowance + bal.adjustments - bal.approved - bal.pending as formula_remaining
from bal
join public.profiles p on p.id = bal.employee_id
left join indep i on i.employee_id = bal.employee_id and i.leave_type_id = bal.leave_type_id
where bal.approved <> coalesce(i.approved, 0)
   or bal.pending  <> coalesce(i.pending, 0)
   or (not bal.is_unlimited and bal.remaining <> bal.allowance + bal.adjustments - bal.approved - bal.pending)
order by p.full_name, bal.leave_type_name;

-- ---------------------------------------------------------------------
-- 5. Anyone already over a limit (remaining < 0) — these need an admin
--    adjustment; they are not changed by 0027.
-- ---------------------------------------------------------------------
select p.full_name, b.leave_type_name, b.year, b.allowance, b.adjustments, b.approved, b.pending, b.remaining
from (select extract(year from (now() at time zone 'Africa/Nairobi'))::int as y) yr,
     lateral public.leave_balances(yr.y) b
join public.profiles p on p.id = b.employee_id
where b.type_active and b.remaining < 0
order by p.full_name, b.leave_type_name;
