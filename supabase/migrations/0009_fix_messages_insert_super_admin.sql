-- 0009_fix_messages_insert_super_admin.sql
-- Fixes FR-COM-02: Admin unable to send broadcast/department messages.
--
-- Bug: "messages_insert" (0006_messaging.sql) gated broadcast/department
-- posting on is_org_staff() alone:
--
--   public.is_org_staff()
--   or exists (select 1 from conversations where id = conversation_id
--              and type = 'direct')
--
-- is_org_staff() only covers 'org_admin'/'hr_admin' (0002_profiles_and_auth.sql)
-- and deliberately excludes 'super_admin' — every other org-scoped policy
-- in this codebase (see organization_settings_update, attendance_days_*,
-- deductions_*, leave_requests_*, reports_*, and even this migration's own
-- conversations_insert policy) pairs that with an explicit
-- `public.is_super_admin() or (...)` bypass. messages_insert was the one
-- place that pairing was missing, so the bootstrapped Super Admin account
-- (scripts/bootstrap-super-admin.ts) could create a broadcast/department
-- channel (conversations_insert already has the bypass) but was then
-- rejected by RLS the moment they tried to post the first message into
-- it — can_access_conversation() grants them read access via its own
-- is_super_admin() bypass, so the failure only surfaced on send, not on
-- open.
--
-- Fix: add the same is_super_admin() bypass used everywhere else. Direct
-- conversations were never affected (the `type = 'direct'` exists-check
-- already let anyone with access post), so this only changes behavior
-- for broadcast/department.
drop policy "messages_insert" on public.messages;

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
