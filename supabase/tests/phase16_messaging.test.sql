-- supabase/tests/phase16_messaging.test.sql
--
-- Phase 16 exit-criteria tests, written as plain SQL so they need nothing
-- beyond psql. Run against a database with migrations applied:
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/phase16_messaging.test.sql
--   (local Supabase: postgresql://postgres:postgres@127.0.0.1:54322/postgres)
--
-- Everything runs inside one transaction that is ROLLED BACK at the end, so
-- it leaves no data behind. Any failed assertion raises and aborts the run;
-- a clean run prints "ALL PHASE 16 TESTS PASSED".
--
-- Do NOT run against production: it creates (then rolls back) auth.users rows.

begin;

create schema t16;
grant usage on schema t16 to authenticated;

create function t16.act_as(p_uid uuid) returns void language plpgsql as $$
begin
  reset role;
  if p_uid is not null then
    perform set_config('request.jwt.claim.sub', p_uid::text, true);
    set local role authenticated;
  else
    perform set_config('request.jwt.claim.sub', '', true);
  end if;
end $$;

create function t16.eq(p_label text, p_actual text, p_expected text) returns void language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'FAIL: % (expected %, got %)', p_label, p_expected, p_actual;
  end if;
  raise notice 'pass: %', p_label;
end $$;

-- Runs p_sql as the current role and requires it to raise.
create function t16.fails(p_label text, p_sql text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    raise notice 'pass: % (%)', p_label, left(sqlerrm, 70);
    return;
  end;
  raise exception 'FAIL: % (statement succeeded but should have been rejected)', p_label;
end $$;

grant execute on all functions in schema t16 to authenticated;

-- ---------------------------------------------------------------- fixtures
-- Org A: admin ann, hr hal, employees e1 (Sales) e2 (Sales) e3 (Ops), inactive e4
-- Org B: admin bob, employee beth
insert into auth.users (id, email)
select id, email from (values
  ('00000000-0000-0000-0000-0000000000a1'::uuid, 'ann@a.test'),
  ('00000000-0000-0000-0000-0000000000a2', 'hal@a.test'),
  ('00000000-0000-0000-0000-0000000000e1', 'e1@a.test'),
  ('00000000-0000-0000-0000-0000000000e2', 'e2@a.test'),
  ('00000000-0000-0000-0000-0000000000e3', 'e3@a.test'),
  ('00000000-0000-0000-0000-0000000000e4', 'e4@a.test'),
  ('00000000-0000-0000-0000-0000000000b1', 'bob@b.test'),
  ('00000000-0000-0000-0000-0000000000b2', 'beth@b.test')
) v(id, email);

insert into public.organizations (id, name) values
  ('11111111-1111-1111-1111-111111111111', 'Org A'),
  ('22222222-2222-2222-2222-222222222222', 'Org B');

-- Phase 17: department membership is department_id (profiles.department text is frozen legacy).
insert into public.departments (id, organization_id, name) values
  ('d1000000-0000-0000-0000-00000000000a', '11111111-1111-1111-1111-111111111111', 'Sales'),
  ('d1000000-0000-0000-0000-00000000000b', '11111111-1111-1111-1111-111111111111', 'Ops'),
  ('d2000000-0000-0000-0000-00000000000a', '22222222-2222-2222-2222-222222222222', 'Sales');

insert into public.profiles (id, organization_id, role, full_name, username, email, department_id, status, profile_completed, must_change_password) values
  ('00000000-0000-0000-0000-0000000000a1', '11111111-1111-1111-1111-111111111111', 'org_admin', 'Ann Admin', 'ann', 'ann@a.test', null, 'active', true, false),
  ('00000000-0000-0000-0000-0000000000a2', '11111111-1111-1111-1111-111111111111', 'hr_admin',  'Hal HR',    'hal', 'hal@a.test', null, 'active', true, false),
  ('00000000-0000-0000-0000-0000000000e1', '11111111-1111-1111-1111-111111111111', 'employee',  'Eve One',   'e1',  'e1@a.test', 'd1000000-0000-0000-0000-00000000000a', 'active', true, false),
  ('00000000-0000-0000-0000-0000000000e2', '11111111-1111-1111-1111-111111111111', 'employee',  'Eli Two',   'e2',  'e2@a.test', 'd1000000-0000-0000-0000-00000000000a', 'active', true, false),
  ('00000000-0000-0000-0000-0000000000e3', '11111111-1111-1111-1111-111111111111', 'employee',  'Edd Three', 'e3',  'e3@a.test', 'd1000000-0000-0000-0000-00000000000b', 'active', true, false),
  ('00000000-0000-0000-0000-0000000000e4', '11111111-1111-1111-1111-111111111111', 'employee',  'Ian Inactive', 'e4', 'e4@a.test', 'd1000000-0000-0000-0000-00000000000b', 'inactive', true, false),
  ('00000000-0000-0000-0000-0000000000b1', '22222222-2222-2222-2222-222222222222', 'org_admin', 'Bob Admin', 'bob', 'bob@b.test', null, 'active', true, false),
  ('00000000-0000-0000-0000-0000000000b2', '22222222-2222-2222-2222-222222222222', 'employee',  'Beth Emp',  'beth', 'beth@b.test', 'd2000000-0000-0000-0000-00000000000a', 'active', true, false);

create temp table ctx (k text primary key, v text);
grant all on ctx to authenticated;

-- ---------------------------------------------------- contacts (who can see whom)
select t16.act_as('00000000-0000-0000-0000-0000000000e1');
select t16.eq('employee contacts = the 2 admins of own org only',
  (select string_agg(full_name, ',' order by full_name) from public.list_message_contacts()),
  'Ann Admin,Hal HR');
select t16.eq('employee cannot read admin rows from profiles directly (why the picker needs the function)',
  (select count(*) from public.profiles where role in ('org_admin','hr_admin'))::text, '0');

select t16.act_as('00000000-0000-0000-0000-0000000000a1');
select t16.eq('admin contacts = active employees of own org only (no inactive, no other org)',
  (select string_agg(full_name, ',' order by full_name) from public.list_message_contacts()),
  'Edd Three,Eli Two,Eve One');

-- ------------------------------------------------------------- start thread
select t16.act_as('00000000-0000-0000-0000-0000000000e1');
insert into ctx select 'thread_e1_a1', public.start_direct_conversation('00000000-0000-0000-0000-0000000000a1')::text;
select t16.eq('employee can start a thread with an admin', (select (v is not null)::text from ctx where k = 'thread_e1_a1'), 'true');
select t16.eq('second start returns the SAME thread (idempotent)',
  public.start_direct_conversation('00000000-0000-0000-0000-0000000000a1')::text,
  (select v from ctx where k = 'thread_e1_a1'));
select t16.eq('employee can read their new thread',
  (select count(*) from public.conversations where id = (select v::uuid from ctx where k = 'thread_e1_a1'))::text, '1');
select t16.eq('both participant rows exist',
  (select count(*) from public.conversation_participants where conversation_id = (select v::uuid from ctx where k = 'thread_e1_a1'))::text, '2');

select t16.act_as('00000000-0000-0000-0000-0000000000a1');
select t16.eq('admin starting with the same employee lands in the SAME thread (one per pair)',
  public.start_direct_conversation('00000000-0000-0000-0000-0000000000e1')::text,
  (select v from ctx where k = 'thread_e1_a1'));
insert into ctx select 'thread_a1_e2', public.start_direct_conversation('00000000-0000-0000-0000-0000000000e2')::text;
select t16.eq('admin can start a thread with another employee (different thread)',
  (select (v <> (select v from ctx where k = 'thread_e1_a1'))::text from ctx where k = 'thread_a1_e2'), 'true');

select t16.act_as('00000000-0000-0000-0000-0000000000a2');
insert into ctx select 'thread_a2_e1', public.start_direct_conversation('00000000-0000-0000-0000-0000000000e1')::text;
select t16.eq('a different admin gets their own thread with the same employee',
  (select (v <> (select v from ctx where k = 'thread_e1_a1'))::text from ctx where k = 'thread_a2_e1'), 'true');

-- -------------------------------------------------- who-can-message-whom rule
select t16.act_as('00000000-0000-0000-0000-0000000000e1');
select t16.fails('employee cannot start a thread with another employee',
  $$select public.start_direct_conversation('00000000-0000-0000-0000-0000000000e2')$$);
select t16.fails('employee cannot start a thread with an admin of another org',
  $$select public.start_direct_conversation('00000000-0000-0000-0000-0000000000b1')$$);
select t16.fails('cannot message yourself',
  $$select public.start_direct_conversation('00000000-0000-0000-0000-0000000000e1')$$);
select t16.fails('unknown profile id is rejected',
  $$select public.start_direct_conversation('99999999-9999-9999-9999-999999999999')$$);

select t16.act_as('00000000-0000-0000-0000-0000000000a1');
select t16.fails('admin cannot start a thread with another admin',
  $$select public.start_direct_conversation('00000000-0000-0000-0000-0000000000a2')$$);
select t16.fails('admin cannot start a thread with an inactive employee',
  $$select public.start_direct_conversation('00000000-0000-0000-0000-0000000000e4')$$);
select t16.fails('admin cannot start a thread with an employee of another org',
  $$select public.start_direct_conversation('00000000-0000-0000-0000-0000000000b2')$$);

select t16.act_as(null);
select t16.fails('anonymous (no auth.uid) cannot start a thread',
  $$select public.start_direct_conversation('00000000-0000-0000-0000-0000000000e1')$$);

-- Direct-thread creation is function-only: client inserts are closed.
select t16.act_as('00000000-0000-0000-0000-0000000000e1');
select t16.fails('employee cannot insert a direct conversation directly',
  $$insert into public.conversations (organization_id, type, created_by) values ('11111111-1111-1111-1111-111111111111','direct','00000000-0000-0000-0000-0000000000e1')$$);
select t16.fails('employee cannot insert participant rows directly',
  $$insert into public.conversation_participants (conversation_id, profile_id) values ((select v::uuid from ctx where k='thread_e1_a1'), '00000000-0000-0000-0000-0000000000e1')$$);
select t16.fails('employee cannot create a broadcast channel',
  $$insert into public.conversations (organization_id, type, created_by, title) values ('11111111-1111-1111-1111-111111111111','broadcast','00000000-0000-0000-0000-0000000000e1','x')$$);

-- -------------------------------------------- messaging both ways + isolation
select t16.act_as('00000000-0000-0000-0000-0000000000e1');
insert into public.messages (conversation_id, organization_id, sender_id, body)
values ((select v::uuid from ctx where k='thread_e1_a1'), '11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000e1', 'Hi Admin, it is Eve');
select t16.eq('employee can send into their thread',
  (select count(*) from public.messages where conversation_id = (select v::uuid from ctx where k='thread_e1_a1'))::text, '1');

select t16.act_as('00000000-0000-0000-0000-0000000000a1');
select t16.eq('admin sees the employee message', (select body from public.messages where conversation_id = (select v::uuid from ctx where k='thread_e1_a1')), 'Hi Admin, it is Eve');
insert into public.messages (conversation_id, organization_id, sender_id, body)
values ((select v::uuid from ctx where k='thread_e1_a1'), '11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000a1', 'Hello Eve');
select t16.eq('admin can reply', (select count(*) from public.messages where conversation_id = (select v::uuid from ctx where k='thread_e1_a1'))::text, '2');

select t16.act_as('00000000-0000-0000-0000-0000000000e2');
select t16.eq('EXIT CRITERION: employee e2 cannot read e1''s direct thread (conversation)',
  (select count(*) from public.conversations where id = (select v::uuid from ctx where k='thread_e1_a1'))::text, '0');
select t16.eq('EXIT CRITERION: employee e2 cannot read e1''s direct thread (messages)',
  (select count(*) from public.messages where conversation_id = (select v::uuid from ctx where k='thread_e1_a1'))::text, '0');
select t16.eq('e2 cannot read e1''s thread participants',
  (select count(*) from public.conversation_participants where conversation_id = (select v::uuid from ctx where k='thread_e1_a1'))::text, '0');
select t16.fails('e2 cannot post into e1''s thread',
  $$insert into public.messages (conversation_id, organization_id, sender_id, body) values ((select v::uuid from ctx where k='thread_e1_a1'), '11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000e2', 'sneaky')$$);
select t16.eq('conversation_people returns nothing for a thread e2 cannot access',
  (select count(*) from public.conversation_people(array[(select v::uuid from ctx where k='thread_e1_a1')], true))::text, '0');
select t16.eq('e2 sees only their own thread in the inbox',
  (select count(*) from public.conversations where type = 'direct')::text, '1');

select t16.act_as('00000000-0000-0000-0000-0000000000b2');
select t16.eq('employee of ANOTHER org sees no Org A conversations',
  (select count(*) from public.conversations)::text, '0');
select t16.act_as('00000000-0000-0000-0000-0000000000b1');
select t16.eq('admin of ANOTHER org sees no Org A conversations',
  (select count(*) from public.conversations)::text, '0');

-- --------------------------------------------- names visible to thread members
select t16.act_as('00000000-0000-0000-0000-0000000000e1');
select t16.eq('employee can resolve the admin''s name in their own thread',
  (select full_name from public.conversation_people(array[(select v::uuid from ctx where k='thread_e1_a1')]) where profile_id = '00000000-0000-0000-0000-0000000000a1'),
  'Ann Admin');

-- ----------------------------------------------- inbox activity + notifications
select t16.act_as(null);
select t16.eq('conversation last_message_preview tracks the latest message',
  (select last_message_preview from public.conversations where id = (select v::uuid from ctx where k='thread_e1_a1')), 'Hello Eve');
select t16.eq('direct message -> admin got a new_message notification linking to /admin/messages/<id>',
  (select count(*) from public.notifications where profile_id = '00000000-0000-0000-0000-0000000000a1' and type = 'new_message'
     and link = '/admin/messages/' || (select v from ctx where k='thread_e1_a1') and body = 'Hi Admin, it is Eve')::text, '1');
select t16.eq('direct message -> employee got a new_message notification linking to /me/messages/<id>',
  (select count(*) from public.notifications where profile_id = '00000000-0000-0000-0000-0000000000e1' and type = 'new_message'
     and link = '/me/messages/' || (select v from ctx where k='thread_e1_a1') and body = 'Hello Eve')::text, '1');
select t16.eq('sender is never notified of their own message',
  (select count(*) from public.notifications where profile_id = '00000000-0000-0000-0000-0000000000e1' and body = 'Hi Admin, it is Eve')::text, '0');
select t16.eq('the other admin (not a participant) is not notified',
  (select count(*) from public.notifications where profile_id = '00000000-0000-0000-0000-0000000000a2' and type = 'new_message')::text, '0');

-- ---------------------------------------------------- broadcast + department
select t16.act_as('00000000-0000-0000-0000-0000000000a1');
insert into public.conversations (id, organization_id, type, title, created_by)
values ('bc000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'broadcast', 'All staff', '00000000-0000-0000-0000-0000000000a1');
insert into public.conversations (id, organization_id, type, department_id, title, created_by)
values ('dc000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'department', 'd1000000-0000-0000-0000-00000000000a', 'Sales team', '00000000-0000-0000-0000-0000000000a1');
insert into public.messages (conversation_id, organization_id, sender_id, body) values
  ('bc000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000a1', 'Office closed Friday'),
  ('dc000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000a1', 'Sales standup moved');

select t16.act_as('00000000-0000-0000-0000-0000000000e3');
select t16.eq('Ops employee sees the broadcast', (select count(*) from public.messages where conversation_id = 'bc000000-0000-0000-0000-000000000001')::text, '1');
select t16.eq('Ops employee does NOT see the Sales department channel', (select count(*) from public.messages where conversation_id = 'dc000000-0000-0000-0000-000000000001')::text, '0');
select t16.fails('employee cannot post into a broadcast',
  $$insert into public.messages (conversation_id, organization_id, sender_id, body) values ('bc000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000e3', 'nope')$$);
select t16.act_as('00000000-0000-0000-0000-0000000000e2');
select t16.eq('Sales employee sees the Sales channel', (select count(*) from public.messages where conversation_id = 'dc000000-0000-0000-0000-000000000001')::text, '1');
select t16.eq('employee can resolve the admin sender name on a broadcast (include_senders)',
  (select full_name from public.conversation_people(array['bc000000-0000-0000-0000-000000000001'::uuid], true) where profile_id = '00000000-0000-0000-0000-0000000000a1'), 'Ann Admin');
select t16.act_as('00000000-0000-0000-0000-0000000000b2');
select t16.eq('other-org employee does not see the broadcast', (select count(*) from public.messages where conversation_id = 'bc000000-0000-0000-0000-000000000001')::text, '0');

select t16.act_as(null);
select t16.eq('broadcast notified every active Org A employee except inactive/other-org (e1,e2,e3)',
  (select string_agg(right(profile_id::text, 2), ',' order by profile_id) from public.notifications where type = 'new_message' and link = '/me/messages/bc000000-0000-0000-0000-000000000001'),
  'e1,e2,e3');
select t16.eq('department message notified only Sales employees (e1,e2)',
  (select string_agg(right(profile_id::text, 2), ',' order by profile_id) from public.notifications where type = 'new_message' and link = '/me/messages/dc000000-0000-0000-0000-000000000001'),
  'e1,e2');
select t16.eq('broadcast notification title uses the channel name',
  (select title from public.notifications where link = '/me/messages/bc000000-0000-0000-0000-000000000001' limit 1), 'All staff');

-- ----------------------------------------------------------- uniqueness guard
select t16.fails('database rejects a second keyed direct thread for the same pair',
  $$insert into public.conversations (organization_id, type, created_by, direct_pair_key) select organization_id, 'direct', created_by, direct_pair_key from public.conversations where id = (select v::uuid from ctx where k='thread_e1_a1')$$);
select t16.fails('direct_pair_key is rejected on non-direct conversations',
  $$insert into public.conversations (organization_id, type, created_by, title, direct_pair_key) values ('11111111-1111-1111-1111-111111111111','broadcast','00000000-0000-0000-0000-0000000000a1','x','k')$$);

-- ----------------------------------------------------------------- realtime
select t16.eq('messages is in the supabase_realtime publication',
  (select count(*) from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='messages')::text, '1');
select t16.eq('notifications is in the supabase_realtime publication',
  (select count(*) from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='notifications')::text, '1');

-- ---------------------------------------------------------- fan-out cap (500)
insert into auth.users (id, email)
select gen_random_uuid(), 'bulk' || g || '@a.test' from generate_series(1, 600) g;
insert into public.profiles (id, organization_id, role, full_name, username, email, status, profile_completed, must_change_password)
select u.id, '11111111-1111-1111-1111-111111111111', 'employee', 'Bulk ' || u.email, 'bulk-' || u.email, u.email, 'active', true, false
from auth.users u where u.email like 'bulk%@a.test';
insert into public.conversations (id, organization_id, type, title, created_by)
values ('bc000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'broadcast', 'Big one', '00000000-0000-0000-0000-0000000000a1');
insert into public.messages (conversation_id, organization_id, sender_id, body)
values ('bc000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000a1', 'to everyone');
select t16.eq('fan-out is capped at 500 notifications per broadcast message',
  (select count(*) from public.notifications where link = '/me/messages/bc000000-0000-0000-0000-000000000002')::text, '500');
select t16.eq('the broadcast message itself is stored regardless of the cap',
  (select count(*) from public.messages where conversation_id = 'bc000000-0000-0000-0000-000000000002')::text, '1');

select t16.act_as(null);
do $$ begin raise notice 'ALL PHASE 16 TESTS PASSED'; end $$;

rollback;
