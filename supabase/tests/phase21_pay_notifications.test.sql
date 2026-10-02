-- supabase/tests/phase21_pay_notifications.test.sql
--
-- Phase 21 exit-criteria tests (plain SQL). Run against a database migrated
-- through 0023:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/phase21_pay_notifications.test.sql
-- One transaction, ROLLED BACK. Never run against production.

begin;

create schema t21;
grant usage on schema t21 to authenticated;

create function t21.act_as(p_uid uuid) returns void language plpgsql as $$
begin
  reset role;
  if p_uid is not null then
    perform set_config('request.jwt.claim.sub', p_uid::text, true);
    set local role authenticated;
  else
    perform set_config('request.jwt.claim.sub', '', true);
  end if;
end $$;

create function t21.eq(p_label text, p_actual text, p_expected text) returns void language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'FAIL: % (expected %, got %)', p_label, p_expected, p_actual;
  end if;
  raise notice 'pass: %', p_label;
end $$;

create function t21.fails(p_label text, p_sql text, p_fragment text default null) returns void language plpgsql as $$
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
grant execute on all functions in schema t21 to authenticated;

-- ---------------------------------------------------------------- fixtures
insert into auth.users (id, email)
select ('00000000-0000-0000-0000-0000000000' || id)::uuid, email from (values
  ('a1','ann@a.test'),('e1','e1@a.test'),('e2','e2@a.test')) v(id, email);

insert into public.organizations (id, name) values ('11111111-1111-1111-1111-111111111111', 'Org A');

insert into public.profiles (id, organization_id, role, full_name, username, email, status, profile_completed, must_change_password, base_salary) values
  ('00000000-0000-0000-0000-0000000000a1', '11111111-1111-1111-1111-111111111111', 'org_admin', 'Ann Admin', 'ann', 'ann@a.test', 'active', true, false, null),
  ('00000000-0000-0000-0000-0000000000e1', '11111111-1111-1111-1111-111111111111', 'employee', 'Eve One', 'e1', 'e1@a.test', 'active', true, false, 50000),
  ('00000000-0000-0000-0000-0000000000e2', '11111111-1111-1111-1111-111111111111', 'employee', 'Eli Two', 'e2', 'e2@a.test', 'active', true, false, 30000);

-- ===================================================== bonus awarded / reversed
select t21.act_as('00000000-0000-0000-0000-0000000000a1');
select public.award_bonuses('[{"employee_id":"00000000-0000-0000-0000-0000000000e1","amount":1500.5}]', 'performance', 'Q3 target smashed');
select t21.eq('bonus_awarded notification sent', (select count(*) from public.notifications where type = 'bonus_awarded' and profile_id = '00000000-0000-0000-0000-0000000000e1')::text, '1');
select t21.eq('...with amount and reason in the body',
  (select body from public.notifications where type = 'bonus_awarded'), 'KES 1,500.50 bonus awarded: Q3 target smashed.');
select t21.eq('...linking to that month''s payslip',
  (select link from public.notifications where type = 'bonus_awarded'), '/me/payslip?month=' || public.pay_period_of(public.nairobi_today()));
select t21.eq('nobody else is notified', (select count(*) from public.notifications where profile_id <> '00000000-0000-0000-0000-0000000000e1')::text, '0');

select public.reverse_bonus((select id from public.bonuses limit 1), 'Wrong person');
select t21.eq('bonus_reversed notification sent', (select count(*) from public.notifications where type = 'bonus_reversed' and profile_id = '00000000-0000-0000-0000-0000000000e1')::text, '1');

-- ===================================================== employee reads own, cannot forge
select t21.act_as('00000000-0000-0000-0000-0000000000e1');
select t21.eq('employee sees own pay notifications', (select count(*) from public.notifications)::text, '2');
select t21.fails('employee cannot forge a notification',
  $q$insert into public.notifications (organization_id, profile_id, type, title, body) values ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000e1', 'bonus_awarded', 'x', 'x')$q$);
select t21.act_as('00000000-0000-0000-0000-0000000000e2');
select t21.eq('another employee sees none of them', (select count(*) from public.notifications)::text, '0');

-- ===================================================== deductions
reset role;
-- (a) sub-hour late: amount 0 -> no notification (the KES 0 bug)
insert into public.deductions (organization_id, employee_id, work_date, deduction_type, amount, hours_late)
values ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000e1', public.nairobi_today(), 'late', 0, 0);
select t21.eq('zero-amount late deduction sends no notification',
  (select count(*) from public.notifications where type = 'deduction_applied')::text, '0');

-- (b) real late deduction: reason in wording
insert into public.deductions (organization_id, employee_id, work_date, deduction_type, amount, hours_late)
values ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000e1', public.nairobi_today() - 1, 'late', 100, 2);
select t21.eq('late deduction body carries hours late',
  (select body from public.notifications where type = 'deduction_applied' and body like 'KES 100.00%'),
  'KES 100.00 deducted for arriving 2 hours late on ' || to_char(public.nairobi_today() - 1, 'DD Mon YYYY') || '.');

-- (c) manual deduction: admin reason included
insert into public.deductions (organization_id, employee_id, work_date, deduction_type, amount, is_manual_adjustment, adjustment_reason, adjusted_by)
values ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000e1', public.nairobi_today(), 'manual', 250, true, 'Damaged equipment', '00000000-0000-0000-0000-0000000000a1');
select t21.eq('manual deduction body carries the reason',
  (select body from public.notifications where type = 'deduction_applied' and body like 'KES 250.00%'),
  'KES 250.00 deducted on ' || to_char(public.nairobi_today(), 'DD Mon YYYY') || ': Damaged equipment.');

-- (d) reversal notifies; reversing a zero row does not
update public.deductions set is_reversed = true, reversed_reason = 'Approved by manager', reversed_by = '00000000-0000-0000-0000-0000000000a1', reversed_at = now()
where deduction_type = 'manual';
select t21.eq('deduction_reversed notification sent',
  (select count(*) from public.notifications where type = 'deduction_reversed')::text, '1');
update public.deductions set is_reversed = true, reversed_reason = 'n/a', reversed_by = '00000000-0000-0000-0000-0000000000a1', reversed_at = now() where amount = 0;
select t21.eq('reversing a zero-amount deduction sends nothing',
  (select count(*) from public.notifications where type = 'deduction_reversed')::text, '1');

-- ===================================================== period close summary
-- Use last month so the close window (04:00 EAT the day after month end) has passed.
create temp table pm as select to_char((public.nairobi_today() - (extract(day from public.nairobi_today())::int))::date, 'YYYY-MM') as p;
grant all on pm to authenticated;
insert into public.bonuses (organization_id, employee_id, pay_period, amount, category, reason, awarded_by)
select '11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000e1', p, 800, 'commission', 'Last month sales', '00000000-0000-0000-0000-0000000000a1' from pm;
insert into public.deductions (organization_id, employee_id, work_date, deduction_type, amount, hours_late)
select '11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000e1', (p || '-05')::date, 'late', 100, 2 from pm;
delete from public.notifications;

select t21.act_as('00000000-0000-0000-0000-0000000000a1');
select public.close_pay_period((select p from pm));
select t21.act_as('00000000-0000-0000-0000-0000000000e1');
select t21.eq('closing sends the employee one pay_summary',
  (select count(*) from public.notifications where type = 'pay_summary')::text, '1');
select t21.eq('summary lists bonuses, deductions and net',
  (select body from public.notifications where type = 'pay_summary'),
  to_char(((select p from pm) || '-01')::date, 'FMMonth YYYY') || ': +KES 800.00 bonuses, -KES 100.00 deductions, net KES 50,700.00.');
select t21.eq('summary links to that month''s payslip',
  (select link from public.notifications where type = 'pay_summary'), '/me/payslip?month=' || (select p from pm));
select t21.act_as('00000000-0000-0000-0000-0000000000e2');
select t21.eq('employee with a salary but no activity still gets their summary',
  (select count(*) from public.notifications where type = 'pay_summary')::text, '1');

rollback;
