-- 0010_repair_conversation_policies.sql
--
-- Defensive re-assertion of the two "conversations"/"messages" insert
-- policies, for projects where the live database's applied-migration
-- state doesn't match this repo (e.g. 0006_messaging.sql was only
-- partially applied, or a policy was hand-edited in the dashboard).
--
-- Symptom this fixes: a legitimate org_admin/hr_admin gets
--   "new row violates row-level security policy for table \"conversations\""
-- when starting a direct/broadcast/department conversation, even though
-- the policy as written in 0006_messaging.sql already permits it. If
-- you're seeing that error, the policy live on your database has
-- drifted from source — this migration restores the intended
-- definition unconditionally. Safe to run even if nothing was wrong.
drop policy if exists "conversations_insert" on public.conversations;

create policy "conversations_insert"
  on public.conversations
  for insert
  to authenticated
  with check (
    public.is_super_admin()
    or (
      organization_id = public.current_org_id()
      and (
        type = 'direct'
        or (type in ('broadcast', 'department') and public.is_org_staff())
      )
    )
  );

-- Re-assert 0009's fix too, so this migration alone is a complete
-- repair of both insert policies regardless of whether 0009 landed.
drop policy if exists "messages_insert" on public.messages;

create policy "messages_insert"
  on public.messages
  for insert
  to authenticated
  with check (
    sender_id = auth.uid()
    and organization_id = public.current_org_id()
    and public.can_access_conversation(conversation_id)
    and (
      public.is_super_admin()
      or public.is_org_staff()
      or exists (
        select 1 from public.conversations c
        where c.id = conversation_id and c.type = 'direct'
      )
    )
  );
