-- supabase/tests/phase18_bulk_messaging.test.sql
--
-- Phase 18 exit-criteria tests (plain SQL). Run against a database migrated
-- through 0020:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/phase18_bulk_messaging.test.sql
-- One transaction, ROLLED BACK. Never run against production.
-- Needs Supabase's storage.objects table (the attachment-policy checks).

begin;

create schema t18;
grant usage on schema t18 to authenticated;

create function t18.act_as(p_uid uuid) returns void language plpgsql as $$
begin
  reset role;
  if p_uid is not null then
    perform set_config('request.jwt.claim.sub', p_uid::text, true);
    set local role authenticated;
  else
    perform set_config('request.jwt.claim.sub', '', true);
  end if;
end $$;

create function t18.eq(p_label text, p_actual text, p_expected text) returns void language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception 'FAIL: % (expected %, got %)', p_label, p_expected, p_actual;
  end if;
  raise notice 'pass: %', p_label;
end $$;

create function t18.fails(p_label text, p_sql text, p_fragment text default null) returns void language plpgsql as $$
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
grant execute on all functions in schema t18 to authenticated;

-- ---------------------------------------------------------------- fixtures
-- Org A: org_admin ann, hr_admin hal, employees e1..e4 (+ inactive e5)
-- Org B: org_admin bob, employee beth
insert into auth.users (id, email)
select ('00000000-0000-0000-0000-0000000000' || id)::uuid, email from (values
  ('a1','ann@a.test'),('a2','hal@a.test'),('e1','e1@a.test'),('e2','e2@a.test'),
  ('e3','e3@a.test'),('e4','e4@a.test'),('e5','e5@a.test'),('b1','bob@b.test'),('b2','beth@b.test')
) v(id, email);

insert into public.organizations (id, name) values
  ('11111111-1111-1111-1111-111111111111', 'Org A'),
  ('22222222-2222-2222-2222-222222222222', 'Org B');

insert into public.profiles (id, organization_id, role, full_name, username, email, status, profile_completed, must_change_password) values
  ('00000000-0000-0000-0000-0000000000a1', '11111111-1111-1111-1111-111111111111', 'org_admin', 'Ann Admin', 'ann', 'ann@a.test', 'active', true, false),
  ('00000000-0000-0000-0000-0000000000a2', '11111111-1111-1111-1111-111111111111', 'hr_admin',  'Hal HR',    'hal', 'hal@a.test', 'active', true, false),
  ('00000000-0000-0000-0000-0000000000e1', '11111111-1111-1111-1111-111111111111', 'employee',  'Eve One',   'e1',  'e1@a.test', 'active', true, false),
  ('00000000-0000-0000-0000-0000000000e2', '11111111-1111-1111-1111-111111111111', 'employee',  'Eli Two',   'e2',  'e2@a.test', 'active', true, false),
  ('00000000-0000-0000-0000-0000000000e3', '11111111-1111-1111-1111-111111111111', 'employee',  'Edd Three', 'e3',  'e3@a.test', 'active', true, false),
  ('00000000-0000-0000-0000-0000000000e4', '11111111-1111-1111-1111-111111111111', 'employee',  'Ena Four',  'e4',  'e4@a.test', 'active', true, false),
  ('00000000-0000-0000-0000-0000000000e5', '11111111-1111-1111-1111-111111111111', 'employee',  'Ian Inactive', 'e5', 'e5@a.test', 'inactive', true, false),
  ('00000000-0000-0000-0000-0000000000b1', '22222222-2222-2222-2222-222222222222', 'org_admin', 'Bob Admin', 'bob', 'bob@b.test', 'active', true, false),
  ('00000000-0000-0000-0000-0000000000b2', '22222222-2222-2222-2222-222222222222', 'employee',  'Beth Emp',  'beth', 'beth@b.test', 'active', true, false);

create temp table ctx (k text primary key, v text);
grant all on ctx to authenticated;

-- ===================================================== individual (default)
select t18.act_as('00000000-0000-0000-0000-0000000000a1');
insert into ctx select 'ind', public.send_bulk_message(
  array['00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-0000000000e2',
        '00000000-0000-0000-0000-0000000000e1', null,                                     -- duplicate + null
        '00000000-0000-0000-0000-0000000000a1']::uuid[],                                   -- the sender themselves
  'Staff meeting at 3pm', null, false, null, 'Departments: none; 2 individually')::text;

select t18.eq('individual: reports 2 recipients (duplicates, null and sender dropped)',
  (select (v::jsonb->>'recipient_count') from ctx where k = 'ind'), '2');
select t18.eq('individual: mode', (select v::jsonb->>'mode' from ctx where k = 'ind'), 'individual');
select t18.eq('individual: one thread per recipient',
  (select jsonb_array_length(v::jsonb->'conversation_ids')::text from ctx where k = 'ind'), '2');
select t18.eq('individual: each message exists once',
  (select count(*) from public.messages where body = 'Staff meeting at 3pm')::text, '2');

select t18.act_as('00000000-0000-0000-0000-0000000000e1');
select t18.eq('recipient e1 sees the message, in their own thread with the admin',
  (select count(*) from public.messages where body = 'Staff meeting at 3pm')::text, '1');
select t18.eq('e1''s thread has exactly 2 participants (admin + e1)',
  (select count(*) from public.conversation_participants)::text, '2');
select t18.eq('e1 got a bell notification',
  (select count(*) from public.notifications where profile_id = '00000000-0000-0000-0000-0000000000e1' and type = 'new_message')::text, '1');

-- replies stay private
insert into public.messages (conversation_id, organization_id, sender_id, body)
select conversation_id, '11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000e1', 'Will be there'
from public.conversation_participants limit 1;

select t18.act_as('00000000-0000-0000-0000-0000000000e2');
select t18.eq('e2 sees their own copy only, NOT e1''s reply',
  (select string_agg(body, '|') from public.messages), 'Staff meeting at 3pm');

select t18.act_as('00000000-0000-0000-0000-0000000000e3');
select t18.eq('unselected employee e3 sees nothing', (select count(*) from public.messages)::text, '0');
select t18.eq('unselected employee e3 gets no notification',
  (select count(*) from public.notifications)::text, '0');

select t18.act_as('00000000-0000-0000-0000-0000000000a1');
select t18.eq('admin was notified of e1''s reply',
  (select count(*) from public.notifications where profile_id = '00000000-0000-0000-0000-0000000000a1' and body = 'Will be there')::text, '1');
select t18.eq('exactly one audit entry for the individual send',
  (select count(*) from public.audit_log where action = 'bulk_message_sent' and metadata->>'mode' = 'individual')::text, '1');
select t18.eq('audit records count and selection, not 200 ids',
  (select (metadata->>'recipient_count' = '2' and metadata->>'selection' = 'Departments: none; 2 individually')::text
   from public.audit_log where action = 'bulk_message_sent' and metadata->>'mode' = 'individual'), 'true');

-- reuse of an existing thread
insert into ctx select 'ind2', public.send_bulk_message(array['00000000-0000-0000-0000-0000000000e1']::uuid[], 'Second note')::text;
select t18.eq('second send to e1 reuses the SAME direct thread (still one thread per pair)',
  (select count(distinct conversation_id)::text from public.messages where sender_id = '00000000-0000-0000-0000-0000000000a1'
   and conversation_id in (select conversation_id from public.conversation_participants where profile_id = '00000000-0000-0000-0000-0000000000e1')), '1');

-- a different admin gets their own threads
select t18.act_as('00000000-0000-0000-0000-0000000000a2');
insert into ctx select 'ind3', public.send_bulk_message(array['00000000-0000-0000-0000-0000000000e1']::uuid[], 'From HR')::text;
select t18.eq('hr_admin may send too', (select v::jsonb->>'recipient_count' from ctx where k = 'ind3'), '1');

-- ============================================================== validation
select t18.act_as('00000000-0000-0000-0000-0000000000a1');
select t18.fails('empty recipient list', $$select public.send_bulk_message('{}'::uuid[], 'x')$$, 'at least one');
select t18.fails('sender-only list counts as empty',
  $$select public.send_bulk_message(array['00000000-0000-0000-0000-0000000000a1']::uuid[], 'x')$$, 'at least one');
select t18.fails('no body and no image',
  $$select public.send_bulk_message(array['00000000-0000-0000-0000-0000000000e1']::uuid[], '   ')$$, 'Write a message');
select t18.fails('inactive recipient rejects the whole send',
  $$select public.send_bulk_message(array['00000000-0000-0000-0000-0000000000e3','00000000-0000-0000-0000-0000000000e5']::uuid[], 'x')$$, 'not active employees');
select t18.fails('another admin as recipient is rejected',
  $$select public.send_bulk_message(array['00000000-0000-0000-0000-0000000000e3','00000000-0000-0000-0000-0000000000a2']::uuid[], 'x')$$, 'not active employees');
select t18.fails('unknown profile id is rejected',
  $$select public.send_bulk_message(array['00000000-0000-0000-0000-0000000000e3','99999999-9999-9999-9999-999999999999']::uuid[], 'x')$$, 'not active employees');
select t18.eq('rejected sends are all-or-nothing: e3 got no thread or message',
  (select count(*) from public.messages m join public.conversation_participants cp on cp.conversation_id = m.conversation_id
   where cp.profile_id = '00000000-0000-0000-0000-0000000000e3')::text, '0');

-- cross-tenant (explicit, like the Phase 1 check)
select t18.fails('org A admin cannot target an org B employee',
  $$select public.send_bulk_message(array['00000000-0000-0000-0000-0000000000b2']::uuid[], 'hi')$$, 'not active employees');
select t18.fails('org A admin cannot smuggle an org B employee into a list',
  $$select public.send_bulk_message(array['00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-0000000000b2']::uuid[], 'hi', null, true, 'Mixed')$$, 'not active employees');
select t18.act_as('00000000-0000-0000-0000-0000000000b1');
select t18.fails('org B admin cannot target org A employees',
  $$select public.send_bulk_message(array['00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-0000000000e2']::uuid[], 'hi')$$, 'not active employees');
select t18.act_as(null);
select t18.eq('no thread was created for the cross-tenant attempts',
  (select count(*) from public.conversations where created_by in ('00000000-0000-0000-0000-0000000000b1') or title = 'Mixed')::text, '0');

select t18.act_as('00000000-0000-0000-0000-0000000000e1');
select t18.fails('employees cannot bulk send',
  $$select public.send_bulk_message(array['00000000-0000-0000-0000-0000000000e2']::uuid[], 'hi')$$, 'Only admins');

-- the cap: 200 ok, 201 rejected
select t18.act_as(null);
insert into auth.users (id, email) select gen_random_uuid(), 'bulk' || g || '@a.test' from generate_series(1, 201) g;
insert into public.profiles (id, organization_id, role, full_name, username, email, status, profile_completed, must_change_password)
select u.id, '11111111-1111-1111-1111-111111111111', 'employee', 'Bulk ' || u.email, 'b-' || u.email, u.email, 'active', true, false
from auth.users u where u.email like 'bulk%@a.test';
select t18.act_as('00000000-0000-0000-0000-0000000000a1');
create temp table bulk_ids on commit drop as
  select array_agg(id) ids from (select id from public.profiles where email like 'bulk%@a.test' order by email) s;
grant all on bulk_ids to authenticated;
select t18.fails('201 recipients rejected',
  $$select public.send_bulk_message((select ids from bulk_ids), 'big')$$, 'at most 200');
select t18.eq('200 recipients accepted',
  (public.send_bulk_message((select ids[1:200] from bulk_ids), 'big')->>'recipient_count'), '200');

-- ============================================================== group thread
select t18.act_as('00000000-0000-0000-0000-0000000000a1');
insert into ctx select 'grp', public.send_bulk_message(
  array['00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-0000000000e2']::uuid[],
  'Project kickoff', null, true, 'Kickoff team', 'Departments: none; 2 individually')::text;
select t18.eq('group: one conversation returned', (select v::jsonb->>'mode' from ctx where k = 'grp'), 'group');
select t18.eq('group: type and title',
  (select type || '/' || title from public.conversations where id = (select (v::jsonb->>'conversation_id')::uuid from ctx where k = 'grp')), 'group/Kickoff team');
select t18.eq('group: participants = admin + 2 recipients',
  (select count(*) from public.conversation_participants where conversation_id = (select (v::jsonb->>'conversation_id')::uuid from ctx where k = 'grp'))::text, '3');
select t18.eq('group: exactly one audit entry',
  (select count(*) from public.audit_log where action = 'bulk_message_sent' and metadata->>'mode' = 'group')::text, '1');
select t18.fails('group needs a non-blank title at the table level',
  $$insert into public.conversations (organization_id, type, title, created_by) values ('11111111-1111-1111-1111-111111111111','group','  ','00000000-0000-0000-0000-0000000000a1')$$);

select t18.act_as('00000000-0000-0000-0000-0000000000e1');
select t18.eq('group: participant e1 reads it', (select count(*) from public.messages where body = 'Project kickoff')::text, '1');
insert into public.messages (conversation_id, organization_id, sender_id, body)
values ((select (v::jsonb->>'conversation_id')::uuid from ctx where k = 'grp'), '11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000e1', 'Count me in');
select t18.eq('group is two-way: participant e1 posted', (select count(*) from public.messages where body = 'Count me in')::text, '1');

select t18.act_as('00000000-0000-0000-0000-0000000000e2');
select t18.eq('group: e2 sees e1''s reply', (select count(*) from public.messages where body = 'Count me in')::text, '1');
select t18.eq('group: e2 was notified of e1''s reply',
  (select count(*) from public.notifications where profile_id = '00000000-0000-0000-0000-0000000000e2' and body = 'Eve One: Count me in')::text, '1');

select t18.act_as('00000000-0000-0000-0000-0000000000e3');
select t18.eq('group: non-participant e3 cannot read it', (select count(*) from public.messages where body in ('Project kickoff','Count me in'))::text, '0');
select t18.fails('group: non-participant e3 cannot post',
  format($$insert into public.messages (conversation_id, organization_id, sender_id, body) values (%L,'11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000e3','sneaky')$$,
         (select v::jsonb->>'conversation_id' from ctx where k = 'grp')));
select t18.eq('group: e3 cannot see the conversation or its participants',
  (select count(*) from public.conversations where type = 'group')::text, '0');

-- broadcast / department stay admin-post-only
select t18.act_as('00000000-0000-0000-0000-0000000000a1');
insert into public.conversations (id, organization_id, type, title, created_by)
values ('bc000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'broadcast', 'All staff', '00000000-0000-0000-0000-0000000000a1');
select t18.act_as('00000000-0000-0000-0000-0000000000e1');
select t18.fails('employees still cannot post into a broadcast',
  $$insert into public.messages (conversation_id, organization_id, sender_id, body) values ('bc000000-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-0000000000e1','nope')$$);

-- ============================================================== attachments
select t18.act_as(null);
insert into storage.buckets (id, name) values ('message-attachments', 'message-attachments') on conflict do nothing;
grant select, insert on storage.objects to authenticated;
-- staff may upload to the bulk folder of their own org; employees and other orgs may not
select t18.act_as('00000000-0000-0000-0000-0000000000a1');
insert into storage.objects (bucket_id, name) values ('message-attachments', '11111111-1111-1111-1111-111111111111/bulk/1-poster.png');
select t18.eq('staff can upload to {org}/bulk/', (select count(*) from storage.objects where name like '%bulk/1-poster.png')::text, '1');
select t18.fails('staff cannot upload into another org''s bulk folder',
  $$insert into storage.objects (bucket_id, name) values ('message-attachments', '22222222-2222-2222-2222-222222222222/bulk/x.png')$$);
select t18.act_as('00000000-0000-0000-0000-0000000000e1');
select t18.fails('employees cannot upload to the bulk folder',
  $$insert into storage.objects (bucket_id, name) values ('message-attachments', '11111111-1111-1111-1111-111111111111/bulk/evil.png')$$);

select t18.act_as('00000000-0000-0000-0000-0000000000a1');
select t18.fails('image path outside {org}/bulk/ is rejected',
  $$select public.send_bulk_message(array['00000000-0000-0000-0000-0000000000e1']::uuid[], 'pic', '22222222-2222-2222-2222-222222222222/bulk/1-poster.png')$$, 'attachment');
select t18.fails('path traversal is rejected',
  $$select public.send_bulk_message(array['00000000-0000-0000-0000-0000000000e1']::uuid[], 'pic', '11111111-1111-1111-1111-111111111111/bulk/../x.png')$$, 'attachment');
select public.send_bulk_message(array['00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-0000000000e2']::uuid[], 'See poster', '11111111-1111-1111-1111-111111111111/bulk/1-poster.png');

select t18.act_as('00000000-0000-0000-0000-0000000000e2');
select t18.eq('recipient e2 can read the single shared upload',
  (select count(*) from storage.objects where name like '%bulk/1-poster.png')::text, '1');
select t18.act_as('00000000-0000-0000-0000-0000000000e3');
select t18.eq('non-recipient e3 cannot read it',
  (select count(*) from storage.objects where name like '%bulk/1-poster.png')::text, '0');
select t18.act_as('00000000-0000-0000-0000-0000000000b2');
select t18.eq('another org''s employee cannot read it',
  (select count(*) from storage.objects where name like '%bulk/1-poster.png')::text, '0');

-- legacy thread-path attachments still work (and the uuid guard does not raise on "bulk")
select t18.act_as('00000000-0000-0000-0000-0000000000a1');
insert into storage.objects (bucket_id, name)
values ('message-attachments', '11111111-1111-1111-1111-111111111111/' || (select (v::jsonb->>'conversation_id') from ctx where k = 'grp') || '/old.png');
select t18.act_as('00000000-0000-0000-0000-0000000000e2');
select t18.eq('thread-path attachment readable by a participant',
  (select count(*) from storage.objects where name like '%/old.png')::text, '1');
select t18.act_as('00000000-0000-0000-0000-0000000000e3');
select t18.eq('thread-path attachment hidden from a non-participant',
  (select count(*) from storage.objects where name like '%/old.png')::text, '0');

select t18.act_as(null);
do $$ begin raise notice 'ALL PHASE 18 TESTS PASSED'; end $$;
rollback;
