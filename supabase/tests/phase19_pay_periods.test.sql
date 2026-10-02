-- supabase/tests/phase19_pay_periods.test.sql
--
-- Phase 19 exit-criteria tests (plain SQL). Run against a database migrated
-- through 0021:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/phase19_pay_periods.test.sql
-- One transaction, ROLLED BACK. Never run against production.

begin;

create schema t19;
grant usage on schema t19 to authenticated;

create function t19.act_as(p_uid uuid) returns void language plpgsql as $$
begin
  reset role;
  if p_uid is not null then
    perform set_config('request.jwt.claim.sub', p_uid::text, true);
    set local role authenticated;
  else
    perform set_config('request.jwt.claim.sub', '', true);
  end if;
end $$;

create function t19.eq(p_label text, p_actual text, p_expected text) returns void language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'FAIL: % (expected %, got %)', p_label, p_expected, p_actual;
  end if;
  raise notice 'pass: %', p_label;
end $$;

create function t19.fails(p_label text, p_sql text, p_fragment text default null) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if p_fragment is not null and position(lower(p_fragment) in lower(sqlerrm)) = 0 then
      raise exception 'FAIL: % (raised "%" but expected it to mention "%")', p_label, sqlerrm, p_fragment;
    end if;
    raise notice 'pass: % (%)', p_label, left(sqlerrm, 70);
    return;
  end;
  raise exception 'FAIL: % (statement succeeded but should have been rejected)', p_label;
end $$;
grant execute on all functions in schema t19 to authenticated;

-- ---------------------------------------------------------------- fixtures
insert into auth.users (id, email)
select ('00000000-0000-0000-0000-0000000000' || id)::uuid, email from (values
  ('a1','ann@a.test'),('a2','hal@a.test'),('e1','e1@a.test'),('e2','e2@a.test'),('b1','bob@b.test')
) v(id, email);

insert into public.organizations (id, name) values
  ('11111111-1111-1111-1111-111111111111', 'Org A'),
  ('22222222-2222-2222-2222-222222222222', 'Org B');

insert into public.profiles (id, organization_id, role, full_name, username, email, status, profile_completed, must_change_password, base_salary) values
  ('00000000-0000-0000-0000-0000000000a1', '11111111-1111-1111-1111-111111111111', 'org_admin', 'Ann Admin', 'ann', 'ann@a.test', 'active', true, false, null),
  ('00000000-0000-0000-0000-0000000000a2', '11111111-1111-1111-1111-111111111111', 'hr_admin',  'Hal HR',    'hal', 'hal@a.test', 'active', true, false, null),
  ('00000000-0000-0000-0000-0000000000e1', '11111111-1111-1111-1111-111111111111', 'employee',  'Eve One',   'e1',  'e1@a.test', 'active', true, false, 52000),
  ('00000000-0000-0000-0000-0000000000e2', '11111111-1111-1111-1111-111111111111', 'employee',  'Eli Two',   'e2',  'e2@a.test', 'active', true, false, 30000),
  ('00000000-0000-0000-0000-0000000000b1', '22222222-2222-2222-2222-222222222222', 'org_admin', 'Bob Admin', 'bob', 'bob@b.test', 'active', true, false, null);

-- Past-month deductions, written the way run_day_close / an admin would.
insert into public.deductions (organization_id, employee_id, work_date, deduction_type, amount, is_manual_adjustment, adjustment_reason) values
  ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000e1','2024-03-05','late',   100,  false, null),
  ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000e1','2024-03-12','absent', 2000, false, null),
  ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000e1','2024-03-20','manual', 500,  true,  'Late laptop return'),
  ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000e2','2024-03-07','late',   50,   false, null);
-- one reversed row must not count
insert into public.deductions (organization_id, employee_id, work_date, deduction_type, amount, is_reversed, reversed_reason) values
  ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000e2','2024-03-09','absent', 1000, true, 'Approved leave');

-- ===================================================== helpers / backfill
select t19.eq('pay_period_of uses YYYY-MM', public.pay_period_of('2024-03-31'), '2024-03');
select t19.eq('backfill: each org has the current Nairobi month open',
  (select count(*) from public.pay_periods where period = public.pay_period_of(public.nairobi_today()) and status = 'open')::text, '2');
select t19.eq('ensure_pay_periods is idempotent', public.ensure_pay_periods()::text, '0');

-- Nairobi boundary: 21:30 UTC on 31 Mar is already 1 Apr in Nairobi
select t19.eq('Nairobi date crosses the month at 21:00 UTC',
  ((timestamptz '2024-03-31 21:30+00') at time zone 'Africa/Nairobi')::date::text, '2024-04-01');
select t19.eq('close allowed from 04:00 EAT the day after month end',
  (public.pay_period_close_allowed_at('2024-03-31') at time zone 'UTC')::text, '2024-04-01 01:00:00');

-- ===================================================== close: permissions & timing
select t19.act_as('00000000-0000-0000-0000-0000000000e1');
select t19.fails('employee cannot close', $q$select public.close_pay_period('2024-03')$q$, 'administrator');
select t19.fails('employee cannot read pay_periods', $q$select 1/ (select count(*) from public.pay_periods)::int$q$);

select t19.act_as('00000000-0000-0000-0000-0000000000a1');
select t19.fails('cannot close the current month', format($q$select public.close_pay_period(%L)$q$, public.pay_period_of(public.nairobi_today())), 'only be closed after');
select t19.fails('invalid period rejected', $q$select public.close_pay_period('2024-13')$q$, 'invalid');

-- ===================================================== close
select public.close_pay_period('2024-03');
select t19.eq('period is closed', (select status from public.pay_periods where period = '2024-03'), 'closed');
select t19.eq('snapshot has both employees', (select count(*) from public.pay_period_entries)::text, '2');
select t19.eq('e1 total = 2600 (late+absent+manual)', (select total_deductions::text from public.pay_period_entries where employee_id = '00000000-0000-0000-0000-0000000000e1'), '2600.00');
select t19.eq('e1 net = 49400', (select net_pay::text from public.pay_period_entries where employee_id = '00000000-0000-0000-0000-0000000000e1'), '49400.00');
select t19.eq('e1 lines count', (select jsonb_array_length(lines)::text from public.pay_period_entries where employee_id = '00000000-0000-0000-0000-0000000000e1'), '3');
select t19.eq('e2 total ignores the reversed row', (select total_deductions::text from public.pay_period_entries where employee_id = '00000000-0000-0000-0000-0000000000e2'), '50.00');
select t19.eq('close audited', (select count(*) from public.audit_log where action = 'pay_period_closed')::text, '1');
select t19.fails('cannot close twice', $q$select public.close_pay_period('2024-03')$q$, 'already closed');

-- ===================================================== guards (user actions)
select t19.fails('manual deduction into closed period rejected',
  $q$insert into public.deductions (organization_id, employee_id, work_date, deduction_type, amount, is_manual_adjustment, adjustment_reason)
     values ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000e1','2024-03-25','manual',10,true,'x')$q$, 'closed');
select t19.fails('reversal in closed period rejected',
  $q$update public.deductions set is_reversed = true, reversed_reason = 'x' where work_date = '2024-03-05'$q$, 'closed');
select t19.fails('amount edit in closed period rejected',
  $q$update public.deductions set amount = 1 where work_date = '2024-03-05'$q$, 'closed');
select t19.fails('moving a deduction out of a closed period rejected',
  $q$update public.deductions set work_date = '2024-04-05' where work_date = '2024-03-05'$q$, 'closed');
-- other months are unaffected
insert into public.deductions (organization_id, employee_id, work_date, deduction_type, amount, is_manual_adjustment, adjustment_reason)
values ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000e1','2024-04-02','manual',10,true,'ok');
select t19.eq('open month still accepts deductions',
  (select count(*) from public.deductions where work_date = '2024-04-02')::text, '1');

-- ===================================================== guard (system insert is skipped, not raised)
select t19.act_as(null);
reset role;
insert into public.deductions (organization_id, employee_id, work_date, deduction_type, amount)
values ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000e2','2024-03-28','absent',999);
select t19.eq('system insert into closed period is skipped',
  (select count(*) from public.deductions where work_date = '2024-03-28')::text, '0');
select t19.eq('both org admins notified once each',
  (select count(*) from public.notifications where type = 'pay_period_blocked')::text, '2');
insert into public.deductions (organization_id, employee_id, work_date, deduction_type, amount)
values ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000e2','2024-03-29','absent',999);
select t19.eq('no notification spam for repeat skips',
  (select count(*) from public.notifications where type = 'pay_period_blocked')::text, '2');
-- ON CONFLICT DO NOTHING (as run_day_close uses) also fine
insert into public.deductions (organization_id, employee_id, work_date, deduction_type, amount)
values ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000e2','2024-03-30','late',5)
on conflict (employee_id, work_date, deduction_type) where deduction_type in ('late','absent') do nothing;
select t19.eq('on-conflict insert path does not error', 'ok', 'ok');

-- ===================================================== visibility
select t19.act_as('00000000-0000-0000-0000-0000000000e1');
select t19.eq('employee sees only their own entry',
  (select count(*) from public.pay_period_entries)::text, '1');
update public.pay_period_entries set total_deductions = 0;   -- RLS: matches 0 rows, no error
select t19.eq('employee cannot alter their snapshot',
  (select total_deductions::text from public.pay_period_entries), '2600.00');
select t19.act_as('00000000-0000-0000-0000-0000000000a2');
select t19.eq('hr admin sees all entries', (select count(*) from public.pay_period_entries)::text, '2');
select t19.act_as('00000000-0000-0000-0000-0000000000b1');
select t19.eq('other org sees nothing', (select count(*) from public.pay_period_entries)::text, '0');
select t19.fails('other org cannot reopen', $q$select public.reopen_pay_period('2024-03', 'sneaky')$q$, 'does not exist');

-- ===================================================== reopen
select t19.act_as('00000000-0000-0000-0000-0000000000a2');
select t19.fails('reopen needs a reason', $q$select public.reopen_pay_period('2024-03', '  ')$q$, 'reason');
select public.reopen_pay_period('2024-03', 'Correct a wrong absence');
select t19.eq('reopened', (select status from public.pay_periods where period = '2024-03'), 'open');
select t19.eq('snapshot discarded', (select count(*) from public.pay_period_entries)::text, '0');
select t19.eq('reopen audited with reason',
  (select reason from public.audit_log where action = 'pay_period_reopened'), 'Correct a wrong absence');
update public.deductions set is_reversed = true, reversed_reason = 'Corrected', reversed_by = '00000000-0000-0000-0000-0000000000a2', reversed_at = now()
where work_date = '2024-03-12';
select t19.eq('reversal works once reopened', (select is_reversed::text from public.deductions where work_date = '2024-03-12'), 'true');
select public.close_pay_period('2024-03');
select t19.eq('re-close re-snapshots with the correction',
  (select total_deductions::text from public.pay_period_entries where employee_id = '00000000-0000-0000-0000-0000000000e1'), '600.00');

rollback;
