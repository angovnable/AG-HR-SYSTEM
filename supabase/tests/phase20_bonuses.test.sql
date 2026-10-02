-- supabase/tests/phase20_bonuses.test.sql
--
-- Phase 20 exit-criteria tests (plain SQL). Run against a database migrated
-- through 0022:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/phase20_bonuses.test.sql
-- One transaction, ROLLED BACK. Never run against production.

begin;

create schema t20;
grant usage on schema t20 to authenticated;

create function t20.act_as(p_uid uuid) returns void language plpgsql as $$
begin
  reset role;
  if p_uid is not null then
    perform set_config('request.jwt.claim.sub', p_uid::text, true);
    set local role authenticated;
  else
    perform set_config('request.jwt.claim.sub', '', true);
  end if;
end $$;

create function t20.eq(p_label text, p_actual text, p_expected text) returns void language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'FAIL: % (expected %, got %)', p_label, p_expected, p_actual;
  end if;
  raise notice 'pass: %', p_label;
end $$;

create function t20.fails(p_label text, p_sql text, p_fragment text default null) returns void language plpgsql as $$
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
grant execute on all functions in schema t20 to authenticated;

-- ---------------------------------------------------------------- fixtures
insert into auth.users (id, email)
select ('00000000-0000-0000-0000-0000000000' || id)::uuid, email from (values
  ('a1','ann@a.test'),('a2','hal@a.test'),('e1','e1@a.test'),('e2','e2@a.test'),('e3','e3@a.test'),
  ('b1','bob@b.test'),('b2','beth@b.test')
) v(id, email);

insert into public.organizations (id, name) values
  ('11111111-1111-1111-1111-111111111111', 'Org A'),
  ('22222222-2222-2222-2222-222222222222', 'Org B');

insert into public.profiles (id, organization_id, role, full_name, username, email, status, profile_completed, must_change_password, base_salary) values
  ('00000000-0000-0000-0000-0000000000a1', '11111111-1111-1111-1111-111111111111', 'org_admin', 'Ann Admin', 'ann', 'ann@a.test', 'active', true, false, null),
  ('00000000-0000-0000-0000-0000000000a2', '11111111-1111-1111-1111-111111111111', 'hr_admin',  'Hal HR',    'hal', 'hal@a.test', 'active', true, false, null),
  ('00000000-0000-0000-0000-0000000000e1', '11111111-1111-1111-1111-111111111111', 'employee',  'Eve One',   'e1',  'e1@a.test', 'active', true, false, 50000),
  ('00000000-0000-0000-0000-0000000000e2', '11111111-1111-1111-1111-111111111111', 'employee',  'Eli Two',   'e2',  'e2@a.test', 'active', true, false, 30000),
  ('00000000-0000-0000-0000-0000000000e3', '11111111-1111-1111-1111-111111111111', 'employee',  'Edd Gone',  'e3',  'e3@a.test', 'inactive', true, false, 30000),
  ('00000000-0000-0000-0000-0000000000b1', '22222222-2222-2222-2222-222222222222', 'org_admin', 'Bob Admin', 'bob', 'bob@b.test', 'active', true, false, null),
  ('00000000-0000-0000-0000-0000000000b2', '22222222-2222-2222-2222-222222222222', 'employee',  'Beth Emp',  'beth', 'beth@b.test', 'active', true, false, 20000);

create temp table ctx (k text primary key, v text);
grant all on ctx to authenticated;

-- ===================================================== award: permissions & validation
select t20.act_as('00000000-0000-0000-0000-0000000000e1');
select t20.fails('employee cannot award',
  $q$select public.award_bonuses('[{"employee_id":"00000000-0000-0000-0000-0000000000e1","amount":100}]', 'other', 'x')$q$, 'administrator');
select t20.fails('employee cannot insert directly',
  $q$insert into public.bonuses (organization_id, employee_id, pay_period, amount, category, reason, awarded_by)
     values ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000e1','2026-10',999,'other','x','00000000-0000-0000-0000-0000000000e1')$q$);

select t20.act_as('00000000-0000-0000-0000-0000000000a1');
select t20.fails('reason required', $q$select public.award_bonuses('[{"employee_id":"00000000-0000-0000-0000-0000000000e1","amount":100}]', 'other', '   ')$q$, 'reason');
select t20.fails('category validated', $q$select public.award_bonuses('[{"employee_id":"00000000-0000-0000-0000-0000000000e1","amount":100}]', 'lottery', 'x')$q$, 'category');
select t20.fails('amount must be positive', $q$select public.award_bonuses('[{"employee_id":"00000000-0000-0000-0000-0000000000e1","amount":0}]', 'other', 'x')$q$, 'positive');
select t20.fails('negative amount rejected', $q$select public.award_bonuses('[{"employee_id":"00000000-0000-0000-0000-0000000000e1","amount":-5}]', 'other', 'x')$q$, 'positive');
select t20.fails('empty list rejected', $q$select public.award_bonuses('[]', 'other', 'x')$q$, 'at least one');
select t20.fails('duplicate employee rejected',
  $q$select public.award_bonuses('[{"employee_id":"00000000-0000-0000-0000-0000000000e1","amount":1},{"employee_id":"00000000-0000-0000-0000-0000000000e1","amount":2}]', 'other', 'x')$q$, 'more than once');
select t20.fails('other org employee rejected',
  $q$select public.award_bonuses('[{"employee_id":"00000000-0000-0000-0000-0000000000b2","amount":100}]', 'other', 'x')$q$, 'your organization');
select t20.fails('inactive employee rejected',
  $q$select public.award_bonuses('[{"employee_id":"00000000-0000-0000-0000-0000000000e3","amount":100}]', 'other', 'x')$q$, 'active employees');
select t20.fails('an admin is not an award target',
  $q$select public.award_bonuses('[{"employee_id":"00000000-0000-0000-0000-0000000000a2","amount":100}]', 'other', 'x')$q$, 'active employees');
select t20.fails('one bad row rolls back the whole call',
  $q$select public.award_bonuses('[{"employee_id":"00000000-0000-0000-0000-0000000000e1","amount":100},{"employee_id":"00000000-0000-0000-0000-0000000000b2","amount":100}]', 'other', 'x')$q$);
select t20.eq('...and nothing was written', (select count(*) from public.bonuses)::text, '0');

-- ===================================================== award: single + multi
insert into ctx select 'single', public.award_bonuses(
  '[{"employee_id":"00000000-0000-0000-0000-0000000000e1","amount":1500.50}]', 'performance', '  Q3 target smashed ')::text;
select t20.eq('single: count 1', (select v::jsonb->>'count' from ctx where k='single'), '1');
select t20.eq('single: lands in the current Nairobi month',
  (select pay_period from public.bonuses limit 1), public.pay_period_of(public.nairobi_today()));
select t20.eq('single: reason trimmed', (select reason from public.bonuses), 'Q3 target smashed');
select t20.eq('single: awarded_by is the caller', (select awarded_by::text from public.bonuses), '00000000-0000-0000-0000-0000000000a1');

insert into ctx select 'multi', public.award_bonuses(
  '[{"employee_id":"00000000-0000-0000-0000-0000000000e1","amount":200},{"employee_id":"00000000-0000-0000-0000-0000000000e2","amount":300.25}]',
  'holiday', 'Eid bonus')::text;
select t20.eq('multi: count 2', (select v::jsonb->>'count' from ctx where k='multi'), '2');
select t20.eq('multi: total 500.25', (select v::jsonb->>'total' from ctx where k='multi'), '500.25');
select t20.eq('every award audited', (select count(*) from public.audit_log where action = 'bonus_awarded')::text, '3');

-- ===================================================== visibility
select t20.act_as('00000000-0000-0000-0000-0000000000e2');
select t20.eq('employee sees only their own bonuses', (select count(*) from public.bonuses)::text, '1');
select t20.act_as('00000000-0000-0000-0000-0000000000a2');
select t20.eq('hr admin sees the org ledger', (select count(*) from public.bonuses)::text, '3');
select t20.act_as('00000000-0000-0000-0000-0000000000b1');
select t20.eq('other org sees nothing', (select count(*) from public.bonuses)::text, '0');
select t20.fails('other org cannot reverse', format($q$select public.reverse_bonus(%L, 'sneaky')$q$, (select id from (select id from public.bonuses) x limit 1)), null);
reset role;
select t20.eq('(sanity) the row is still there after the attempt', (select count(*) from public.bonuses)::text, '3');

-- ===================================================== reversal
select t20.act_as('00000000-0000-0000-0000-0000000000a2');
insert into ctx select 'target', id::text from public.bonuses where category = 'holiday' and employee_id = '00000000-0000-0000-0000-0000000000e2';
select t20.fails('reversal needs a reason', format($q$select public.reverse_bonus(%L, ' ')$q$, (select v from ctx where k='target')), 'reason');
select public.reverse_bonus((select v::uuid from ctx where k='target'), 'Awarded to wrong person');
select t20.eq('row stays, flagged reversed', (select is_reversed::text from public.bonuses where id = (select v::uuid from ctx where k='target')), 'true');
select t20.eq('reversal reason + actor stored', (select reversed_reason || '/' || reversed_by::text from public.bonuses where id = (select v::uuid from ctx where k='target')),
  'Awarded to wrong person/00000000-0000-0000-0000-0000000000a2');
select t20.eq('reversal audited', (select count(*) from public.audit_log where action = 'bonus_reversed')::text, '1');
select t20.fails('cannot reverse twice', format($q$select public.reverse_bonus(%L, 'again')$q$, (select v from ctx where k='target')), 'already');
delete from public.bonuses;   -- RLS: no delete policy, matches 0 rows
select t20.eq('delete removed nothing (no policy)', (select count(*) from public.bonuses)::text, '3');

-- immutability, even for definer-level writers
reset role;
select t20.fails('amount cannot be edited', $q$update public.bonuses set amount = 1 where category = 'performance'$q$, 'cannot be edited');
select t20.fails('reason cannot be edited', $q$update public.bonuses set reason = 'x' where category = 'performance'$q$, 'cannot be edited');
select t20.fails('reversal cannot be undone',
  format($q$update public.bonuses set is_reversed = false where id = %L$q$, (select v from ctx where k='target')), 'un-reversed');

-- ===================================================== closed-period guard + snapshot
insert into public.bonuses (organization_id, employee_id, pay_period, amount, category, reason, awarded_by) values
  ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000e1','2024-03',800,'commission','March sales','00000000-0000-0000-0000-0000000000a1'),
  ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000e1','2024-03',50,'other','Mistake','00000000-0000-0000-0000-0000000000a1');
update public.bonuses set is_reversed = true, reversed_reason = 'typo' where reason = 'Mistake';
insert into public.deductions (organization_id, employee_id, work_date, deduction_type, amount) values
  ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000e1','2024-03-05','late',100);

select t20.act_as('00000000-0000-0000-0000-0000000000a1');
select public.close_pay_period('2024-03');
select t20.eq('snapshot bonuses = 800 (reversed one excluded)',
  (select total_bonuses::text from public.pay_period_entries where employee_id = '00000000-0000-0000-0000-0000000000e1'), '800.00');
select t20.eq('snapshot bonus lines carry category + reason',
  (select bonus_lines->0->>'category' || '/' || (bonus_lines->0->>'reason') from public.pay_period_entries where employee_id = '00000000-0000-0000-0000-0000000000e1'), 'commission/March sales');
select t20.eq('net = base + bonuses - deductions (50000 + 800 - 100)',
  (select net_pay::text from public.pay_period_entries where employee_id = '00000000-0000-0000-0000-0000000000e1'), '50700.00');
select t20.eq('close audit records bonus total', (select metadata->>'total_bonuses' from public.audit_log where action = 'pay_period_closed'), '800.00');

reset role;
select t20.fails('bonus cannot be added to a closed period',
  $q$insert into public.bonuses (organization_id, employee_id, pay_period, amount, category, reason, awarded_by)
     values ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000e1','2024-03',10,'other','late add','00000000-0000-0000-0000-0000000000a1')$q$, 'closed');
select t20.act_as('00000000-0000-0000-0000-0000000000a1');
select t20.fails('bonus cannot be reversed in a closed period',
  format($q$select public.reverse_bonus(%L, 'oops')$q$, (select id::text from public.bonuses where reason = 'March sales')), 'closed');

select public.reopen_pay_period('2024-03', 'fix');
select public.reverse_bonus((select id from public.bonuses where reason = 'March sales'), 'Reopened to correct');
select public.close_pay_period('2024-03');
select t20.eq('re-close reflects the reversal',
  (select total_bonuses::text || '/' || net_pay::text from public.pay_period_entries where employee_id = '00000000-0000-0000-0000-0000000000e1'), '0.00/49900.00');

rollback;
