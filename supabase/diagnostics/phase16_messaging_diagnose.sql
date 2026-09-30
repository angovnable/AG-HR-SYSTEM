-- supabase/diagnostics/phase16_messaging_diagnose.sql
--
-- Phase 16, Step 1 — diagnose the LIVE Supabase project before (and after)
-- applying 0018_messaging_repair.sql. READ-ONLY: every statement is a
-- SELECT, nothing is changed. Paste into the Supabase SQL Editor and record
-- the output in docs/phase-16-messaging-repair.md.

-- 1. Policies actually live on the messaging tables (compare with 0006/0009/0010/0018)
select schemaname, tablename, policyname, cmd, roles, qual, with_check
from pg_policies
where (schemaname = 'public' and tablename in ('conversations', 'conversation_participants', 'messages', 'profiles'))
   or (schemaname = 'storage' and tablename = 'objects' and policyname like 'message_attachments%')
order by schemaname, tablename, policyname;

-- 2. Is RLS enabled?
select relname, relrowsecurity as rls_enabled
from pg_class
where relnamespace = 'public'::regnamespace
  and relname in ('conversations', 'conversation_participants', 'messages', 'notifications');

-- 3. Realtime publication membership (messages and notifications must both be listed)
select schemaname, tablename
from pg_publication_tables
where pubname = 'supabase_realtime'
order by 1, 2;

-- 4. Which messaging functions exist (after 0018 all six should appear)
select p.proname, pg_get_function_identity_arguments(p.oid) as args, p.prosecdef as security_definer
from pg_proc p
where p.pronamespace = 'public'::regnamespace
  and p.proname in ('can_access_conversation', 'start_direct_conversation', 'list_message_contacts',
                    'conversation_people', 'notify_on_message_insert', 'messages_touch_conversation')
order by 1;

-- 5. Current notification type constraint (after 0018 it must include 'new_message')
select conname, pg_get_constraintdef(oid) as definition
from pg_constraint
where conrelid = 'public.notifications'::regclass and contype = 'c';

-- 6. Data health: duplicate direct threads per pair, and half-created threads
--    (threads left with fewer than two participants by the old client-side flow)
select 'duplicate direct threads for a pair' as check_name, count(*) as n
from (
  select min(cp.profile_id::text) a, max(cp.profile_id::text) b
  from public.conversation_participants cp
  join public.conversations c on c.id = cp.conversation_id and c.type = 'direct'
  group by cp.conversation_id
  having count(*) = 2
) pairs
group by a, b
having count(*) > 1
union all
select 'direct threads with <> 2 participants', count(*)
from (
  select c.id
  from public.conversations c
  left join public.conversation_participants cp on cp.conversation_id = c.id
  where c.type = 'direct'
  group by c.id
  having count(cp.id) <> 2
) broken;

-- 7. Reproduce the employee-side failures exactly as the app hits them.
--    Replace the UUID with a real EMPLOYEE's profile id, run the block as-is,
--    and record the error text. (Transaction is rolled back; nothing persists.)
--
-- begin;
--   set local role authenticated;
--   select set_config('request.jwt.claim.sub', '<EMPLOYEE-PROFILE-UUID>', true);
--   -- (a) can the employee see any admin? (pre-0018 picker reads this; expect 0 rows)
--   select count(*) from public.profiles where role in ('org_admin', 'hr_admin');
--   -- (b) does starting a thread fail? (pre-0018 expect: violates row-level security policy for table "conversations")
--   insert into public.conversations (organization_id, type, created_by)
--   select organization_id, 'direct', id from public.profiles where id = '<EMPLOYEE-PROFILE-UUID>'
--   returning id;
-- rollback;
