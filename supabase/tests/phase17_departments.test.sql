-- supabase/tests/phase17_departments.test.sql
--
-- Phase 17 exit-criteria tests (plain SQL, needs only psql). Run against a
-- database with migrations applied through 0019:
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/phase17_departments.test.sql
--
-- One transaction, ROLLED BACK at the end. A failed assertion aborts the run;
-- a clean run prints "ALL PHASE 17 TESTS PASSED". Never run against production
-- (it creates, then rolls back, auth.users rows).
-- The legacy-text backfill is covered separately by phase17_backfill_seed.sql
-- / phase17_backfill_verify.sql because it needs pre-0019 data.

begin;

create schema t17;
grant usage on schema t17 to authenticated;

create function t17.act_as(p_uid uuid) returns void language plpgsql as $$
begin
  reset role;
  if p_uid is not null then
    perform set_config('request.jwt.claim.sub', p_uid::text, true);
    set local role authenticated;
  else
    perform set_config('request.jwt.claim.sub', '', true);
  end if;
end $$;

create function t17.eq(p_label text, p_actual text, p_expected text) returns void language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'FAIL: % (expected %, got %)', p_label, p_expected, p_actual;
  end if;
  raise notice 'pass: %', p_label;
end $$;

-- Runs p_sql as the current role; requires it to raise, and (optionally) the
-- message to contain p_fragment.
create function t17.fails(p_label text, p_sql text, p_fragment text default null) returns void language plpgsql as $$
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

grant execute on all functions in schema t17 to authenticated;

-- ---------------------------------------------------------------- fixtures
-- Org A: org_admin ann, hr_admin hal, employees e1 (Sales) e2 (Sales) e3 (Ops)
-- Org B: org_admin bob, employee beth (Sales-B)
insert into auth.users (id, email)
select id, email from (values
  ('00000000-0000-0000-0000-0000000000a1'::uuid, 'ann@a.test'),
  ('00000000-0000-0000-0000-0000000000a2', 'hal@a.test'),
  ('00000000-0000-0000-0000-0000000000e1', 'e1@a.test'),
  ('00000000-0000-0000-0000-0000000000e2', 'e2@a.test'),
  ('00000000-0000-0000-0000-0000000000e3', 'e3@a.test'),
  ('00000000-0000-0000-0000-0000000000b1', 'bob@b.test'),
  ('00000000-0000-0000-0000-0000000000b2', 'beth@b.test')
) v(id, email);

insert into public.organizations (id, name) values
  ('11111111-1111-1111-1111-111111111111', 'Org A'),
  ('22222222-2222-2222-2222-222222222222', 'Org B');

insert into public.departments (id, organization_id, name, status) values
  ('d1000000-0000-0000-0000-00000000000a', '11111111-1111-1111-1111-111111111111', 'Sales', 'active'),
  ('d1000000-0000-0000-0000-00000000000b', '11111111-1111-1111-1111-111111111111', 'Ops', 'active'),
  ('d1000000-0000-0000-0000-00000000000c', '11111111-1111-1111-1111-111111111111', 'Old Dept', 'inactive'),
  ('d2000000-0000-0000-0000-00000000000a', '22222222-2222-2222-2222-222222222222', 'Sales-B', 'active');

insert into public.positions (id, organization_id, department_id, title) values
  ('f1000000-0000-0000-0000-00000000000a', '11111111-1111-1111-1111-111111111111', 'd1000000-0000-0000-0000-00000000000a', 'Sales Rep'),
  ('f1000000-0000-0000-0000-00000000000b', '11111111-1111-1111-1111-111111111111', 'd1000000-0000-0000-0000-00000000000b', 'Ops Lead');

insert into public.work_locations (id, organization_id, name, latitude, longitude, radius_meters) values
  ('a1000000-0000-0000-0000-00000000000a', '11111111-1111-1111-1111-111111111111', 'HQ', -1.28, 36.82, 100),
  ('a2000000-0000-0000-0000-00000000000a', '22222222-2222-2222-2222-222222222222', 'B-HQ', -1.30, 36.80, 100);

insert into public.profiles (id, organization_id, role, full_name, username, email, department_id, base_salary, status, profile_completed, must_change_password) values
  ('00000000-0000-0000-0000-0000000000a1', '11111111-1111-1111-1111-111111111111', 'org_admin', 'Ann Admin', 'ann', 'ann@a.test', null, null, 'active', true, false),
  ('00000000-0000-0000-0000-0000000000a2', '11111111-1111-1111-1111-111111111111', 'hr_admin',  'Hal HR',    'hal', 'hal@a.test', null, null, 'active', true, false),
  ('00000000-0000-0000-0000-0000000000e1', '11111111-1111-1111-1111-111111111111', 'employee',  'Eve One',   'e1',  'e1@a.test', 'd1000000-0000-0000-0000-00000000000a', 50000, 'active', true, false),
  ('00000000-0000-0000-0000-0000000000e2', '11111111-1111-1111-1111-111111111111', 'employee',  'Eli Two',   'e2',  'e2@a.test', 'd1000000-0000-0000-0000-00000000000a', 40000, 'active', true, false),
  ('00000000-0000-0000-0000-0000000000e3', '11111111-1111-1111-1111-111111111111', 'employee',  'Edd Three', 'e3',  'e3@a.test', 'd1000000-0000-0000-0000-00000000000b', 30000, 'active', true, false),
  ('00000000-0000-0000-0000-0000000000b1', '22222222-2222-2222-2222-222222222222', 'org_admin', 'Bob Admin', 'bob', 'bob@b.test', null, null, 'active', true, false),
  ('00000000-0000-0000-0000-0000000000b2', '22222222-2222-2222-2222-222222222222', 'employee',  'Beth Emp',  'beth', 'beth@b.test', 'd2000000-0000-0000-0000-00000000000a', 20000, 'active', true, false);

insert into public.conversations (id, organization_id, type, department_id, title, created_by) values
  ('dc000000-0000-0000-0000-00000000000a', '11111111-1111-1111-1111-111111111111', 'department', 'd1000000-0000-0000-0000-00000000000a', 'Sales channel', '00000000-0000-0000-0000-0000000000a1'),
  ('dc000000-0000-0000-0000-00000000000b', '11111111-1111-1111-1111-111111111111', 'department', 'd1000000-0000-0000-0000-00000000000b', 'Ops channel', '00000000-0000-0000-0000-0000000000a1');
insert into public.messages (conversation_id, organization_id, sender_id, body) values
  ('dc000000-0000-0000-0000-00000000000a', '11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000a1', 'Sales history'),
  ('dc000000-0000-0000-0000-00000000000b', '11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000a1', 'Ops history');

-- helper: full-state call with sensible defaults taken from the row, overriding
-- only what a test changes
create function t17.edit(
  p_id uuid,
  p_role text default null, p_dept uuid default '00000000-0000-0000-0000-000000000000', p_pos uuid default '00000000-0000-0000-0000-000000000000',
  p_mgr uuid default '00000000-0000-0000-0000-000000000000',
  p_salary numeric default -1, p_status text default null, p_name text default null, p_loc uuid default '00000000-0000-0000-0000-000000000000',
  p_note text default null, p_eff date default null
) returns void language plpgsql as $$
declare o public.profiles%rowtype;
begin
  select * into o from public.profiles where id = p_id;
  perform public.update_employee_record(
    p_id,
    coalesce(p_name, o.full_name), o.phone, o.job_title,
    coalesce(p_role, o.role),
    case when p_loc = '00000000-0000-0000-0000-000000000000' then o.work_location_id else p_loc end,
    case when p_salary = -1 then o.base_salary else p_salary end,
    coalesce(p_status, o.status),
    case when p_dept = '00000000-0000-0000-0000-000000000000' then o.department_id else p_dept end,
    case when p_pos  = '00000000-0000-0000-0000-000000000000' then o.position_id else p_pos end,
    case when p_mgr  = '00000000-0000-0000-0000-000000000000' then o.reporting_manager_id else p_mgr end,
    o.employment_type, o.contract_start_date, o.contract_end_date,
    p_note, p_eff);
end $$;
grant execute on function t17.edit to authenticated;

-- ============================================================ reallocation
select t17.act_as('00000000-0000-0000-0000-0000000000e1');
select t17.eq('before: Sales employee sees the Sales channel',
  (select count(*) from public.messages where conversation_id = 'dc000000-0000-0000-0000-00000000000a')::text, '1');
select t17.eq('before: Sales employee does NOT see the Ops channel',
  (select count(*) from public.messages where conversation_id = 'dc000000-0000-0000-0000-00000000000b')::text, '0');

select t17.act_as('00000000-0000-0000-0000-0000000000a2'); -- hr_admin may reallocate
select t17.edit('00000000-0000-0000-0000-0000000000e1', p_dept => 'd1000000-0000-0000-0000-00000000000b',
                p_pos => 'f1000000-0000-0000-0000-00000000000b', p_note => 'Moved to cover Ops', p_eff => date '2026-09-15');

select t17.eq('department_id changed on the profile',
  (select department_id::text from public.profiles where id = '00000000-0000-0000-0000-0000000000e1'),
  'd1000000-0000-0000-0000-00000000000b');
select t17.eq('exactly one history row written',
  (select count(*) from public.employee_department_history where employee_id = '00000000-0000-0000-0000-0000000000e1')::text, '1');
select t17.eq('history row: from Sales to Ops, by hal, with note and effective date',
  (select (from_department_id = 'd1000000-0000-0000-0000-00000000000a' and to_department_id = 'd1000000-0000-0000-0000-00000000000b'
           and changed_by = '00000000-0000-0000-0000-0000000000a2' and note = 'Moved to cover Ops' and effective_date = date '2026-09-15')::text
   from public.employee_department_history where employee_id = '00000000-0000-0000-0000-0000000000e1'), 'true');
select t17.eq('audit_log entry written with names and reason',
  (select (metadata->>'from_department' = 'Sales' and metadata->>'to_department' = 'Ops' and reason = 'Moved to cover Ops' and actor_id = '00000000-0000-0000-0000-0000000000a2')::text
   from public.audit_log where action = 'department_reallocated' and target_id = '00000000-0000-0000-0000-0000000000e1'), 'true');

select t17.act_as('00000000-0000-0000-0000-0000000000e1');
select t17.eq('after: moved employee immediately LOSES the Sales channel',
  (select count(*) from public.messages where conversation_id = 'dc000000-0000-0000-0000-00000000000a')::text, '0');
select t17.eq('after: ...and GAINS the Ops channel, earlier history included',
  (select count(*) from public.messages where conversation_id = 'dc000000-0000-0000-0000-00000000000b')::text, '1');
select t17.eq('employee can read their own department history',
  (select count(*) from public.employee_department_history)::text, '1');

select t17.act_as('00000000-0000-0000-0000-0000000000e2');
select t17.eq('colleague cannot read someone else''s department history',
  (select count(*) from public.employee_department_history)::text, '0');

-- Saving without touching the department writes no new history row
select t17.act_as('00000000-0000-0000-0000-0000000000a1');
select t17.edit('00000000-0000-0000-0000-0000000000e1', p_name => 'Eve One-Renamed');
select t17.eq('an unrelated edit does not add history',
  (select count(*) from public.employee_department_history where employee_id = '00000000-0000-0000-0000-0000000000e1')::text, '1');

-- A plain UPDATE (not the RPC) is covered too, with a default effective date
update public.profiles set department_id = 'd1000000-0000-0000-0000-00000000000a' where id = '00000000-0000-0000-0000-0000000000e2';
select t17.eq('direct update of department_id is still logged (trigger, not app code)',
  (select count(*) from public.employee_department_history where employee_id = '00000000-0000-0000-0000-0000000000e2')::text, '0'); -- e2 already in Sales: no change, no row
update public.profiles set department_id = 'd1000000-0000-0000-0000-00000000000b' where id = '00000000-0000-0000-0000-0000000000e2';
select t17.eq('direct update with a real change writes a row',
  (select count(*) from public.employee_department_history where employee_id = '00000000-0000-0000-0000-0000000000e2')::text, '1');
select t17.eq('...effective today in Africa/Nairobi by default',
  (select (effective_date = (now() at time zone 'Africa/Nairobi')::date)::text from public.employee_department_history where employee_id = '00000000-0000-0000-0000-0000000000e2'), 'true');

-- Append-only
-- (no update/delete policy => RLS filters every row out, so the statement "succeeds" on 0 rows)
with u as (update public.employee_department_history set note = 'tampered' returning 1)
  select t17.eq('history rows cannot be updated (0 rows affected)', (select count(*) from u)::text, '0');
with d as (delete from public.employee_department_history returning 1)
  select t17.eq('history rows cannot be deleted (0 rows affected)', (select count(*) from d)::text, '0');
select t17.fails('history rows cannot be inserted by clients',
  $$insert into public.employee_department_history (organization_id, employee_id, to_department_id) values ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000e3','d1000000-0000-0000-0000-00000000000a')$$);

-- Point-in-time lookup. e1: Sales -> Ops effective 2026-09-15
select t17.eq('department_on before the move = Sales',
  public.employee_department_on('00000000-0000-0000-0000-0000000000e1', date '2026-09-01')::text, 'd1000000-0000-0000-0000-00000000000a');
select t17.eq('department_on the effective date = Ops',
  public.employee_department_on('00000000-0000-0000-0000-0000000000e1', date '2026-09-15')::text, 'd1000000-0000-0000-0000-00000000000b');
select t17.eq('department_on long after = Ops',
  public.employee_department_on('00000000-0000-0000-0000-0000000000e1', date '2027-01-01')::text, 'd1000000-0000-0000-0000-00000000000b');
select t17.eq('never-moved employee: department_on = current',
  public.employee_department_on('00000000-0000-0000-0000-0000000000e3', date '2020-01-01')::text, 'd1000000-0000-0000-0000-00000000000b');

-- ===================================================== validation messages
select t17.fails('cannot use another organization''s department',
  $$select t17.edit('00000000-0000-0000-0000-0000000000e3', p_dept => 'd2000000-0000-0000-0000-00000000000a')$$, 'active department');
select t17.fails('cannot move into an inactive department',
  $$select t17.edit('00000000-0000-0000-0000-0000000000e3', p_dept => 'd1000000-0000-0000-0000-00000000000c')$$, 'active department');
select t17.fails('position must belong to the chosen department',
  $$select t17.edit('00000000-0000-0000-0000-0000000000e3', p_dept => 'd1000000-0000-0000-0000-00000000000a', p_pos => 'f1000000-0000-0000-0000-00000000000b')$$, 'does not belong');
select t17.fails('employee cannot be their own manager',
  $$select t17.edit('00000000-0000-0000-0000-0000000000e3', p_mgr => '00000000-0000-0000-0000-0000000000e3')$$, 'own manager');
select t17.edit('00000000-0000-0000-0000-0000000000e3', p_mgr => '00000000-0000-0000-0000-0000000000e2');
select t17.fails('reporting loops are rejected (e2 -> e3 while e3 -> e2)',
  $$select t17.edit('00000000-0000-0000-0000-0000000000e2', p_mgr => '00000000-0000-0000-0000-0000000000e3')$$, 'loop');
select t17.fails('manager from another org is rejected',
  $$select t17.edit('00000000-0000-0000-0000-0000000000e3', p_mgr => '00000000-0000-0000-0000-0000000000b2')$$, 'manager');
select t17.fails('work location from another org is rejected',
  $$select t17.edit('00000000-0000-0000-0000-0000000000e3', p_loc => 'a2000000-0000-0000-0000-00000000000a')$$, 'work location');
select t17.fails('negative salary rejected', $$select t17.edit('00000000-0000-0000-0000-0000000000e3', p_salary => -5)$$ , 'salary');
select t17.fails('blank name rejected', $$select t17.edit('00000000-0000-0000-0000-0000000000e3', p_name => '   ')$$, 'name');
select t17.fails('cannot deactivate your own account',
  $$select t17.edit('00000000-0000-0000-0000-0000000000a1', p_status => 'inactive')$$, 'own account');

-- Cross-tenant: an Org A admin cannot see or edit Org B people
select t17.fails('org A admin cannot edit an org B employee',
  $$select t17.edit('00000000-0000-0000-0000-0000000000b2', p_name => 'Hacked')$$);
select t17.eq('org B employee untouched',
  (select full_name from public.profiles where id = '00000000-0000-0000-0000-0000000000b2') , null); -- invisible to org A
select t17.act_as(null);
select t17.eq('org B employee name intact',
  (select full_name from public.profiles where id = '00000000-0000-0000-0000-0000000000b2'), 'Beth Emp');

-- ===================================================== salary + status audit
select t17.act_as('00000000-0000-0000-0000-0000000000a2');
select t17.edit('00000000-0000-0000-0000-0000000000e3', p_salary => 35000, p_status => 'inactive', p_loc => 'a1000000-0000-0000-0000-00000000000a');
select t17.eq('salary change is audited like the list-inline editor does',
  (select (metadata->>'previous_base_salary' = '30000.00' and metadata->>'new_base_salary' = '35000')::text
   from public.audit_log where action = 'salary_changed' and target_id = '00000000-0000-0000-0000-0000000000e3'), 'true');
select t17.eq('status change is audited',
  (select count(*) from public.audit_log where action = 'employee_status_changed' and target_id = '00000000-0000-0000-0000-0000000000e3')::text, '1');
select t17.eq('work location updated',
  (select work_location_id::text from public.profiles where id = '00000000-0000-0000-0000-0000000000e3'), 'a1000000-0000-0000-0000-00000000000a');

-- ============================================================== role guard
select t17.act_as('00000000-0000-0000-0000-0000000000a2'); -- hr_admin
select t17.fails('hr_admin cannot promote an employee (RPC)',
  $$select t17.edit('00000000-0000-0000-0000-0000000000e2', p_role => 'hr_admin')$$, 'Org Admin');
select t17.fails('hr_admin cannot promote themselves (RPC)',
  $$select t17.edit('00000000-0000-0000-0000-0000000000a2', p_role => 'org_admin')$$, 'Org Admin');
select t17.fails('hr_admin cannot bypass the RPC with a plain UPDATE',
  $$update public.profiles set role = 'org_admin' where id = '00000000-0000-0000-0000-0000000000a2'$$, 'Org Admin');
select t17.fails('hr_admin cannot demote an org_admin either',
  $$update public.profiles set role = 'employee' where id = '00000000-0000-0000-0000-0000000000a1'$$, 'Org Admin');
select t17.edit('00000000-0000-0000-0000-0000000000e2', p_name => 'Eli Two B');
select t17.eq('hr_admin can still edit non-role fields (role unchanged in the same call)',
  (select full_name from public.profiles where id = '00000000-0000-0000-0000-0000000000e2'), 'Eli Two B');

select t17.act_as('00000000-0000-0000-0000-0000000000a1'); -- org_admin
select t17.edit('00000000-0000-0000-0000-0000000000e2', p_role => 'hr_admin');
select t17.eq('org_admin can change a role', (select role from public.profiles where id = '00000000-0000-0000-0000-0000000000e2'), 'hr_admin');
select t17.eq('role change audited',
  (select (metadata->>'previous_role' = 'employee' and metadata->>'new_role' = 'hr_admin' and actor_id = '00000000-0000-0000-0000-0000000000a1')::text
   from public.audit_log where action = 'role_changed' and target_id = '00000000-0000-0000-0000-0000000000e2'), 'true');
select t17.fails('org_admin cannot change their own role',
  $$select t17.edit('00000000-0000-0000-0000-0000000000a1', p_role => 'employee')$$, 'own role');
select t17.fails('org_admin cannot mint a super_admin (RPC)',
  $$select t17.edit('00000000-0000-0000-0000-0000000000e3', p_role => 'super_admin')$$, 'Super Admin');
select t17.fails('org_admin cannot mint a super_admin (plain UPDATE)',
  $$update public.profiles set role = 'super_admin' where id = '00000000-0000-0000-0000-0000000000e3'$$, 'Super Admin');

-- ================================================ employee self-edit limits
select t17.act_as('00000000-0000-0000-0000-0000000000e1');
update public.profiles set
  phone = '0700000000',
  department_id = 'd1000000-0000-0000-0000-00000000000a',
  base_salary = 999999,
  full_name = 'Renamed Myself',
  work_location_id = null,
  job_title = 'CEO',
  reporting_manager_id = '00000000-0000-0000-0000-0000000000e3'
where id = '00000000-0000-0000-0000-0000000000e1';
select t17.eq('employee can edit their phone', (select phone from public.profiles where id = '00000000-0000-0000-0000-0000000000e1'), '0700000000');
select t17.eq('employee cannot change own department',
  (select department_id::text from public.profiles where id = '00000000-0000-0000-0000-0000000000e1'), 'd1000000-0000-0000-0000-00000000000b');
select t17.eq('employee cannot change own salary',
  (select base_salary::text from public.profiles where id = '00000000-0000-0000-0000-0000000000e1'), '50000.00');
select t17.eq('employee cannot rename themselves',
  (select full_name from public.profiles where id = '00000000-0000-0000-0000-0000000000e1'), 'Eve One-Renamed');
select t17.eq('employee cannot change own job title or manager',
  (select (job_title is distinct from 'CEO' and reporting_manager_id is null)::text from public.profiles where id = '00000000-0000-0000-0000-0000000000e1'), 'true');
select t17.fails('employee cannot change own role',
  $$update public.profiles set role = 'org_admin' where id = '00000000-0000-0000-0000-0000000000e1'$$, 'Org Admin');
select t17.fails('employee cannot call update_employee_record',
  $$select t17.edit('00000000-0000-0000-0000-0000000000e1', p_name => 'Me')$$, 'admins');

-- ============================================ legacy text is frozen / safety net
select t17.act_as(null);
update public.profiles set department = 'Sales' where id = '00000000-0000-0000-0000-0000000000e3';
select t17.eq('stale write of legacy text resolves to the matching department_id',
  (select department_id::text from public.profiles where id = '00000000-0000-0000-0000-0000000000e3'), 'd1000000-0000-0000-0000-00000000000a');
select t17.eq('...and the legacy text itself is never stored',
  (select department from public.profiles where id = '00000000-0000-0000-0000-0000000000e3'), null);
select t17.eq('service-role style change (no signed-in user) is in the history with changed_by NULL',
  (select (changed_by is null)::text from public.employee_department_history
   where employee_id = '00000000-0000-0000-0000-0000000000e3' order by created_at desc limit 1), 'true');
select t17.eq('...and writes no audit row (audit_log.actor_id is NOT NULL)',
  (select count(*) from public.audit_log where action = 'department_reallocated' and target_id = '00000000-0000-0000-0000-0000000000e3')::text, '0');
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000f1', 'new@a.test');
insert into public.profiles (id, organization_id, role, full_name, username, email, department)
values ('00000000-0000-0000-0000-0000000000f1', '11111111-1111-1111-1111-111111111111', 'employee', 'New Hire', 'nh', 'new@a.test', 'ops');
select t17.eq('stale INSERT with legacy text "ops" lands in the Ops department by name',
  (select department_id::text from public.profiles where id = '00000000-0000-0000-0000-0000000000f1'), 'd1000000-0000-0000-0000-00000000000b');

-- ============================================== department channel notifications
-- Ops members now: e1 (reallocated), e2 (moved by direct UPDATE, later made hr_admin
-- so NOT an employee recipient), new hire. e3 is in Sales.
select t17.act_as('00000000-0000-0000-0000-0000000000a1');
insert into public.messages (conversation_id, organization_id, sender_id, body)
values ('dc000000-0000-0000-0000-00000000000b', '11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000a1', 'Ops standup');
select t17.act_as(null);
select t17.eq('Ops message notifies CURRENT Ops employees only (e1, new hire) — not Sales, not the hr_admin',
  (select string_agg(profile_id::text, ',' order by profile_id) from public.notifications where body like '%Ops standup%'),
  '00000000-0000-0000-0000-0000000000e1,00000000-0000-0000-0000-0000000000f1');

-- contacts list shows the department NAME
select t17.act_as('00000000-0000-0000-0000-0000000000a1');
select t17.eq('message contacts show department names from department_id',
  (select department from public.list_message_contacts() where full_name = 'Eve One-Renamed'), 'Ops');

-- ================================================== backfill report is admin-only
select t17.act_as('00000000-0000-0000-0000-0000000000e1');
select t17.eq('employees cannot read the backfill report',
  (select count(*) from public.department_backfill_report)::text, '0');

select t17.act_as(null);
do $$ begin raise notice 'ALL PHASE 17 TESTS PASSED'; end $$;
rollback;
