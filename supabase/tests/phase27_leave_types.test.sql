-- supabase/tests/phase27_leave_types.test.sql
--
-- Phase 27 exit-criteria tests (plain SQL). Run against a database migrated
-- through 0027:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/phase27_leave_types.test.sql
-- One transaction, ROLLED BACK. Never run against production.
--
-- Covers: the fixed type set for a new organisation, the guard (no add /
-- rename / switch off / "no limit" / revive), archived types taking no new
-- requests while an already-pending one can still be decided, and the
-- approval / rejection notices stating the remaining balance.

begin;

create schema t27;
grant usage on schema t27 to authenticated;

create function t27.act_as(p_uid uuid) returns void language plpgsql as $$
begin
  reset role;
  if p_uid is not null then
    perform set_config('request.jwt.claim.sub', p_uid::text, true);
    set local role authenticated;
  else
    perform set_config('request.jwt.claim.sub', '', true);
  end if;
end $$;

create function t27.eq(p_label text, p_actual text, p_expected text) returns void language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'FAIL: % (expected %, got %)', p_label, p_expected, p_actual;
  end if;
  raise notice 'pass: %', p_label;
end $$;

create function t27.fails(p_label text, p_sql text, p_fragment text default null) returns void language plpgsql as $$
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
grant execute on all functions in schema t27 to authenticated;

-- ---------------------------------------------------------------- fixtures
insert into auth.users (id, email)
select ('00000000-0000-0000-0000-0000000000' || id)::uuid, email from (values
  ('a1','ann@a.test'),('e1','e1@a.test'),('b1','bob@b.test')) v(id, email);

insert into public.organizations (id, name) values
  ('11111111-1111-1111-1111-111111111111', 'Org A'), ('22222222-2222-2222-2222-222222222222', 'Org B');

insert into public.profiles (id, organization_id, role, full_name, username, email, status, profile_completed, must_change_password) values
  ('00000000-0000-0000-0000-0000000000a1', '11111111-1111-1111-1111-111111111111', 'org_admin', 'Ann Admin', 'ann', 'ann@a.test', 'active', true, false),
  ('00000000-0000-0000-0000-0000000000e1', '11111111-1111-1111-1111-111111111111', 'employee',  'Eve One',   'e1',  'e1@a.test', 'active', true, false),
  ('00000000-0000-0000-0000-0000000000b1', '22222222-2222-2222-2222-222222222222', 'org_admin', 'Bob Admin', 'bob', 'bob@b.test', 'active', true, false);

-- A legacy Compassionate type with a pending request on it, as production has
-- it before 0027 archives it. The guards are switched off only to build the
-- fixture (inside this rolled-back transaction).
alter table public.leave_types disable trigger leave_types_guard;
alter table public.leave_requests disable trigger leave_requests_enforce_balance;
insert into public.leave_types (id, organization_id, name, annual_entitlement_days, status)
values ('c0c0c0c0-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'Compassionate', 3, 'inactive');
insert into public.leave_requests (id, organization_id, employee_id, leave_type_id, start_date, end_date, reason)
values ('c0c0c0c0-0000-0000-0000-0000000000f1', '11111111-1111-1111-1111-111111111111',
        '00000000-0000-0000-0000-0000000000e1', 'c0c0c0c0-0000-0000-0000-000000000001',
        '2027-05-03', '2027-05-04', 'legacy request');
alter table public.leave_types enable trigger leave_types_guard;
alter table public.leave_requests enable trigger leave_requests_enforce_balance;

-- ===================================================== a new organisation has exactly the three types
select t27.eq('new organisation has exactly three types',
  (select count(*) from public.leave_types where organization_id = '22222222-2222-2222-2222-222222222222')::text, '3');
select t27.eq('seeded keys, names and days (Annual 21 / Sick 14 / Emergency 5)',
  (select string_agg(type_key || '=' || name || ':' || trim_scale(annual_entitlement_days)::text, ', ' order by type_key)
   from public.leave_types where organization_id = '22222222-2222-2222-2222-222222222222'),
  'annual=Annual:21, emergency=Emergency:5, sick=Sick:14');
select t27.eq('none is unlimited and all are active',
  (select count(*) from public.leave_types where organization_id = '22222222-2222-2222-2222-222222222222'
     and (is_unlimited or status <> 'active'))::text, '0');

-- ===================================================== the guard: only the days can change
select t27.act_as('00000000-0000-0000-0000-0000000000a1');
select t27.fails('admin cannot add a leave type',
  $q$insert into public.leave_types (organization_id, name, annual_entitlement_days) values ('11111111-1111-1111-1111-111111111111', 'Study', 5)$q$, 'fixed');
select t27.fails('admin cannot add a type even with a made-up key',
  $q$insert into public.leave_types (organization_id, name, annual_entitlement_days, type_key) values ('11111111-1111-1111-1111-111111111111', 'Study', 5, 'study')$q$);
select t27.fails('admin cannot rename Annual',
  $q$update public.leave_types set name = 'Vacation' where organization_id = '11111111-1111-1111-1111-111111111111' and type_key = 'annual'$q$, 'renamed');
select t27.fails('admin cannot switch Sick off',
  $q$update public.leave_types set status = 'inactive' where organization_id = '11111111-1111-1111-1111-111111111111' and type_key = 'sick'$q$, 'switched off');
select t27.fails('admin cannot make Emergency unlimited',
  $q$update public.leave_types set is_unlimited = true where organization_id = '11111111-1111-1111-1111-111111111111' and type_key = 'emergency'$q$, 'limit');
select t27.fails('admin cannot re-key a type',
  $q$update public.leave_types set type_key = 'sick' where organization_id = '11111111-1111-1111-1111-111111111111' and type_key = 'annual'$q$);
select t27.fails('admin cannot revive the archived Compassionate type',
  $q$update public.leave_types set status = 'active' where id = 'c0c0c0c0-0000-0000-0000-000000000001'$q$, 'archived');
select t27.fails('admin cannot turn Compassionate into a fixed type',
  $q$update public.leave_types set type_key = 'emergency' where id = 'c0c0c0c0-0000-0000-0000-000000000001'$q$);
select t27.fails('days above 366 rejected',
  $q$update public.leave_types set annual_entitlement_days = 400 where organization_id = '11111111-1111-1111-1111-111111111111' and type_key = 'annual'$q$, 'between');

update public.leave_types set annual_entitlement_days = 25
where organization_id = '11111111-1111-1111-1111-111111111111' and type_key = 'annual';
select t27.eq('admin can change the days', (select trim_scale(annual_entitlement_days)::text from public.leave_types
  where organization_id = '11111111-1111-1111-1111-111111111111' and type_key = 'annual'), '25');
update public.leave_types set annual_entitlement_days = 21
where organization_id = '11111111-1111-1111-1111-111111111111' and type_key = 'annual';

-- ===================================================== balances: three active types, key present
select t27.act_as('00000000-0000-0000-0000-0000000000e1');
select t27.eq('employee sees the three active types, in key order available',
  (select string_agg(leave_type_key, ',' order by leave_type_key) from public.leave_balances(2027, '00000000-0000-0000-0000-0000000000e1') where type_active),
  'annual,emergency,sick');
select t27.eq('Compassionate is not active in the balances',
  (select count(*) from public.leave_balances(2027, '00000000-0000-0000-0000-0000000000e1') where leave_type_name = 'Compassionate' and type_active)::text, '0');

-- ===================================================== archived type takes no NEW requests
select t27.fails('employee cannot request archived Compassionate leave',
  $q$insert into public.leave_requests (organization_id, employee_id, leave_type_id, start_date, end_date, reason)
     values ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000e1', 'c0c0c0c0-0000-0000-0000-000000000001', '2027-06-07', '2027-06-08', 'x')$q$,
  'no longer available');

-- ===================================================== approval notice states the balance
-- Annual 21 days (org default), working week Mon-Sat. 1-3 Mar 2027 = Mon-Wed = 3 days.
select t27.act_as('00000000-0000-0000-0000-0000000000e1');
insert into public.leave_requests (id, organization_id, employee_id, leave_type_id, start_date, end_date, reason)
select 'a0a0a0a0-0000-0000-0000-000000000001', organization_id, '00000000-0000-0000-0000-0000000000e1', id, '2027-03-01', '2027-03-03', 'holiday'
from public.leave_types where organization_id = '11111111-1111-1111-1111-111111111111' and type_key = 'annual';

select t27.eq('pending days are held: 21 - 3 = 18',
  (select trim_scale(remaining)::text from public.leave_balances(2027, '00000000-0000-0000-0000-0000000000e1') where leave_type_key = 'annual'), '18');
select t27.eq('and shown as pending',
  (select trim_scale(pending)::text from public.leave_balances(2027, '00000000-0000-0000-0000-0000000000e1') where leave_type_key = 'annual'), '3');

select t27.act_as('00000000-0000-0000-0000-0000000000a1');
update public.leave_requests set status = 'approved', reviewed_by = '00000000-0000-0000-0000-0000000000a1' where id = 'a0a0a0a0-0000-0000-0000-000000000001';
select t27.act_as(null);
select t27.eq('approval notice states the new balance',
  (select body from public.notifications where profile_id = '00000000-0000-0000-0000-0000000000e1' and body like 'Your 3 annual days%'),
  'Your 3 annual days (01 Mar 2027 to 03 Mar 2027) were approved. You have 18 days left.');

-- Rejection returns the days and says so (2 days, 8-9 Mar 2027).
select t27.act_as('00000000-0000-0000-0000-0000000000e1');
insert into public.leave_requests (id, organization_id, employee_id, leave_type_id, start_date, end_date, reason)
select 'a0a0a0a0-0000-0000-0000-000000000002', organization_id, '00000000-0000-0000-0000-0000000000e1', id, '2027-03-08', '2027-03-09', 'trip'
from public.leave_types where organization_id = '11111111-1111-1111-1111-111111111111' and type_key = 'annual';
select t27.eq('second request held too: 18 - 2 = 16',
  (select trim_scale(remaining)::text from public.leave_balances(2027, '00000000-0000-0000-0000-0000000000e1') where leave_type_key = 'annual'), '16');

select t27.act_as('00000000-0000-0000-0000-0000000000a1');
update public.leave_requests set status = 'rejected', admin_comment = 'Not agreed', reviewed_by = '00000000-0000-0000-0000-0000000000a1'
where id = 'a0a0a0a0-0000-0000-0000-000000000002';
select t27.act_as(null);
select t27.eq('rejection notice says the days came back',
  (select body from public.notifications where profile_id = '00000000-0000-0000-0000-0000000000e1' and body like 'Your 2 annual days%'),
  'Your 2 annual days (08 Mar 2027 to 09 Mar 2027) were rejected. The days have been returned to your balance. You have 18 days left. Comment: Not agreed');
select t27.eq('balance is back to 18 after the rejection',
  (select trim_scale(remaining)::text from public.leave_balances(2027, '00000000-0000-0000-0000-0000000000e1') where leave_type_key = 'annual'), '18');

-- One day reads "was" / "day"; Emergency is its own balance (5 days default).
select t27.act_as('00000000-0000-0000-0000-0000000000e1');
insert into public.leave_requests (id, organization_id, employee_id, leave_type_id, start_date, end_date, reason)
select 'a0a0a0a0-0000-0000-0000-000000000003', organization_id, '00000000-0000-0000-0000-0000000000e1', id, '2027-03-15', '2027-03-15', 'family matter'
from public.leave_types where organization_id = '11111111-1111-1111-1111-111111111111' and type_key = 'emergency';
select t27.act_as('00000000-0000-0000-0000-0000000000a1');
update public.leave_requests set status = 'approved', reviewed_by = '00000000-0000-0000-0000-0000000000a1' where id = 'a0a0a0a0-0000-0000-0000-000000000003';
select t27.act_as(null);
select t27.eq('single-day emergency notice',
  (select body from public.notifications where profile_id = '00000000-0000-0000-0000-0000000000e1' and body like 'Your 1 emergency day%'),
  'Your 1 emergency day (15 Mar 2027 to 15 Mar 2027) was approved. You have 4 days left.');
select t27.eq('annual balance is untouched by emergency leave',
  (select trim_scale(remaining)::text from public.leave_balances(2027, '00000000-0000-0000-0000-0000000000e1') where leave_type_key = 'annual'), '18');

-- A request that spans year-end is stated per year (Sick 14 a year; 5 days = 2 + 3).
select t27.act_as('00000000-0000-0000-0000-0000000000e1');
insert into public.leave_requests (id, organization_id, employee_id, leave_type_id, start_date, end_date, reason)
select 'a0a0a0a0-0000-0000-0000-000000000004', organization_id, '00000000-0000-0000-0000-0000000000e1', id, '2027-12-30', '2028-01-04', 'sick spell'
from public.leave_types where organization_id = '11111111-1111-1111-1111-111111111111' and type_key = 'sick';
select t27.act_as('00000000-0000-0000-0000-0000000000a1');
update public.leave_requests set status = 'approved', reviewed_by = '00000000-0000-0000-0000-0000000000a1' where id = 'a0a0a0a0-0000-0000-0000-000000000004';
select t27.act_as(null);
select t27.eq('year-end notice states each year',
  (select body from public.notifications where profile_id = '00000000-0000-0000-0000-0000000000e1' and body like 'Your 5 sick days%'),
  'Your 5 sick days (30 Dec 2027 to 04 Jan 2028) were approved. You have 12 days in 2027 and 11 days in 2028 left.');

-- ===================================================== the Phase 25 over-limit guard still holds
select t27.act_as('00000000-0000-0000-0000-0000000000e1');
select t27.fails('a request above the remaining Emergency days is still refused',
  $q$insert into public.leave_requests (organization_id, employee_id, leave_type_id, start_date, end_date, reason)
     select organization_id, '00000000-0000-0000-0000-0000000000e1', id, '2027-04-05', '2027-04-10', 'x'
     from public.leave_types where organization_id = '11111111-1111-1111-1111-111111111111' and type_key = 'emergency'$q$,
  'not enough');

-- ===================================================== a request already pending on an archived type can still be decided
select t27.act_as('00000000-0000-0000-0000-0000000000a1');
update public.leave_requests set status = 'rejected', reviewed_by = '00000000-0000-0000-0000-0000000000a1'
where id = 'c0c0c0c0-0000-0000-0000-0000000000f1';
select t27.eq('legacy pending request on an archived type can be rejected',
  (select status from public.leave_requests where id = 'c0c0c0c0-0000-0000-0000-0000000000f1'), 'rejected');

-- ===================================================== other organisation is not affected
select t27.act_as('00000000-0000-0000-0000-0000000000b1');
select t27.eq('Org B admin sees only Org B''s three types',
  (select count(*) from public.leave_types)::text, '3');

rollback;
