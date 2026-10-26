-- 0034_channel_creation_and_message_delete.sql
-- Change request batch 4 — items 1 and 2
--
--   1. FIX: an admin starting a Broadcast or Department channel got
--        new row violates row-level security policy for table "conversations"
--
--   2. NEW: "Delete for everyone" on a sent message.
--
-- ---------------------------------------------------------------------
-- Root cause of (1) — reproduced on a scratch database built from 0001-0033
-- ---------------------------------------------------------------------
-- createChannel() did   insert into conversations (...) returning id
-- (supabase-js .insert().select("id").single()). An INSERT ... RETURNING is
-- checked against the INSERT policy AND the SELECT policy. The SELECT policy
-- is  can_access_conversation(id) , a STABLE function that looks the row up
-- in `conversations`. A STABLE function sees the snapshot taken when the
-- calling statement started, so it cannot see the row that same statement is
-- inserting; it returns false, and Postgres reports the *SELECT* failure with
-- the INSERT-style message above. The same insert WITHOUT `returning`
-- succeeds. So the policies were never "drifted" — the statement shape was
-- the bug, and re-asserting the policies (0010, 0018) could not fix it.
--
-- Same cure Phase 16 used for direct threads (start_direct_conversation):
-- one SECURITY DEFINER function does the validation and the insert and hands
-- back the id, so the browser never needs to read the new row through RLS.
--
-- ---------------------------------------------------------------------
-- 1. create_channel()
-- ---------------------------------------------------------------------
create or replace function public.create_channel(
  p_scope         text,
  p_department_id uuid,
  p_title         text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_org   uuid := public.current_org_id();
  v_title text := nullif(btrim(coalesce(p_title, '')), '');
  v_id    uuid;
begin
  if v_actor is null or not (public.is_org_staff() or public.is_super_admin()) then
    raise exception 'Only an administrator can start a broadcast or department channel.';
  end if;
  if p_scope is null or p_scope not in ('broadcast', 'department') then
    raise exception 'Choose broadcast or department.';
  end if;
  if v_title is null then
    raise exception 'Give the channel a name.';
  end if;

  if p_scope = 'department' then
    if p_department_id is null then
      raise exception 'Choose a department.';
    end if;
    if not exists (
      select 1 from public.departments d
      where d.id = p_department_id and d.organization_id = v_org and d.status = 'active'
    ) then
      raise exception 'Choose an active department from your organization.';
    end if;
  end if;

  insert into public.conversations (organization_id, type, department_id, title, created_by)
  values (v_org, p_scope, case when p_scope = 'department' then p_department_id end, v_title, v_actor)
  returning id into v_id;

  return v_id;
end;
$$;

comment on function public.create_channel(text, uuid, text) is
  'Change request 1. The ONLY supported way to create a broadcast/department channel from the app: an INSERT ... RETURNING through RLS fails because can_access_conversation() is STABLE and cannot see the row being inserted.';

revoke all on function public.create_channel(text, uuid, text) from public, anon;
grant execute on function public.create_channel(text, uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- 2. Delete for everyone — storage of the evidence copy
-- ---------------------------------------------------------------------
-- A deleted message must disappear for BOTH sides, but an HR system cannot let
-- "delete" be a way to destroy a record of what was said. So the original text
-- is moved into deleted_messages, which only organisation administrators can
-- read; the messages row keeps its place in the thread as a tombstone with the
-- content blanked out. Neither participant (sender or receiver) can read the
-- original once it is deleted.
alter table public.messages
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by uuid references public.profiles (id);

comment on column public.messages.deleted_at is
  'Set when the sender used "Delete for everyone". body and image_url are cleared; the original lives in deleted_messages (admin-only).';

-- A tombstone has neither text nor image.
alter table public.messages drop constraint if exists messages_body_or_image;
alter table public.messages
  add constraint messages_body_or_image
  check (body is not null or image_url is not null or deleted_at is not null);

create table if not exists public.deleted_messages (
  message_id          uuid primary key references public.messages (id) on delete cascade,
  organization_id     uuid not null references public.organizations (id),
  conversation_id     uuid not null,
  sender_id           uuid not null references public.profiles (id),
  original_body       text,
  original_image_path text,
  sent_at             timestamptz not null,
  deleted_by          uuid not null references public.profiles (id),
  deleted_at          timestamptz not null default now()
);

comment on table public.deleted_messages is
  'Evidence copy of messages removed with "Delete for everyone". Written only by delete_message_for_everyone(); readable only by organisation administrators (and the Super Admin). The attached image file itself is removed from storage; only its path is kept.';

alter table public.deleted_messages enable row level security;

drop policy if exists "deleted_messages_select" on public.deleted_messages;
create policy "deleted_messages_select"
  on public.deleted_messages
  for select
  to authenticated
  using (
    public.is_super_admin()
    or (organization_id = public.current_org_id() and public.is_org_staff())
  );
-- No insert/update/delete policy: written only by the function below.

-- ---------------------------------------------------------------------
-- 3. delete_message_for_everyone()
-- ---------------------------------------------------------------------
-- Rules (confirm with the client — each is one line to change):
--   * only the person who SENT a message can delete it (an admin deletes their
--     own messages; an employee deletes their own);
--   * no time limit;
--   * a message in a broadcast / department / group thread disappears for
--     everyone who can see that thread. (A "Several people" send creates one
--     copy per recipient thread; deleting one copy removes that copy only.)
-- Returns the storage path of the attachment, if any, so the server action can
-- remove the file (the database cannot delete storage objects safely).
create or replace function public.delete_message_for_everyone(p_message_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor  uuid := auth.uid();
  v_msg    public.messages%rowtype;
  v_latest uuid;
  v_name   text;
  v_preview text;
begin
  if v_actor is null then
    raise exception 'You must be signed in.';
  end if;

  select * into v_msg from public.messages where id = p_message_id for update;
  if not found or v_msg.organization_id is distinct from public.current_org_id() then
    raise exception 'Message not found.';
  end if;
  if v_msg.sender_id <> v_actor then
    raise exception 'You can only delete messages you sent.';
  end if;
  if v_msg.deleted_at is not null then
    raise exception 'This message was already deleted.';
  end if;

  insert into public.deleted_messages (
    message_id, organization_id, conversation_id, sender_id,
    original_body, original_image_path, sent_at, deleted_by
  ) values (
    v_msg.id, v_msg.organization_id, v_msg.conversation_id, v_msg.sender_id,
    v_msg.body, v_msg.image_url, v_msg.created_at, v_actor
  );

  update public.messages
  set body = null, image_url = null, deleted_at = now(), deleted_by = v_actor
  where id = v_msg.id;

  -- If it was the newest message, the inbox preview must not keep showing it.
  select id into v_latest from public.messages
  where conversation_id = v_msg.conversation_id
  order by created_at desc, id desc limit 1;
  if v_latest = v_msg.id then
    update public.conversations
    set last_message_preview = 'This message was deleted'
    where id = v_msg.conversation_id;
  end if;

  -- The bell notification carried a snippet of the text. Blank it (best
  -- effort: matched on conversation link, time window and the exact snippet).
  select full_name into v_name from public.profiles where id = v_msg.sender_id;
  v_preview := public.message_preview_text(v_msg.body, v_msg.image_url);
  update public.notifications
  set body = 'This message was deleted'
  where type = 'new_message'
    and organization_id = v_msg.organization_id
    and link like '%/messages/' || v_msg.conversation_id::text
    and created_at >= v_msg.created_at - interval '5 seconds'
    and created_at <= v_msg.created_at + interval '2 minutes'
    and (body = v_preview or body = coalesce(v_name, 'Someone') || ': ' || v_preview);

  insert into public.audit_log (organization_id, actor_id, action, target_table, target_id, metadata)
  values (v_msg.organization_id, v_actor, 'message_deleted_for_everyone', 'messages', v_msg.id,
          jsonb_build_object('conversation_id', v_msg.conversation_id, 'had_image', v_msg.image_url is not null));

  return jsonb_build_object('image_path', v_msg.image_url);
end;
$$;

comment on function public.delete_message_for_everyone(uuid) is
  'Change request 2. Sender-only. Moves the original into deleted_messages (admin-only), blanks the message for every reader, fixes the inbox preview, redacts the bell snippet, writes audit_log.';

revoke all on function public.delete_message_for_everyone(uuid) from public, anon;
grant execute on function public.delete_message_for_everyone(uuid) to authenticated;
