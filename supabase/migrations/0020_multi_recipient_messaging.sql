-- 0020_multi_recipient_messaging.sql
-- Phase 18 — Multi-Recipient Messaging (FR-MSG-06 to FR-MSG-10,
-- Development Guide Extension 2)
--
-- An admin composes ONE message and sends it to a hand-picked set of
-- employees (the picker can select whole departments; that is a snapshot of
-- the members at send time, unlike the live-membership department channel).
-- Two delivery models, both implemented as a single SECURITY DEFINER
-- function, send_bulk_message():
--   individual (default) — the message lands in each recipient's OWN direct
--                          thread with the admin; replies stay private.
--   group (toggle)       — a new conversation of type 'group' with explicit
--                          participant rows; everyone sees everyone's
--                          replies, and every participant may post.
--
-- Rules enforced in the database (never trusted from the client):
--   * caller is an active org_admin / hr_admin / super_admin;
--   * every recipient is an ACTIVE EMPLOYEE of the caller's own organization
--     — the whole send is rejected otherwise (no silent skipping), which is
--     also what stops one organization targeting another's staff;
--   * at most 200 recipients per send;
--   * all-or-nothing: one transaction, so a failure leaves no half-created
--     threads or messages;
--   * exactly one audit_log entry per send.
--
-- Attachments: the admin uploads ONE image to {org}/bulk/{file}; each
-- message references that path. Reading it is allowed to anyone who can read
-- a message that references it (see can_read_message_attachment()).
--
-- Unchanged on purpose: broadcast and department channels stay admin-post-
-- only; direct threads are still created by start_direct_conversation().

-- ---------------------------------------------------------------------
-- 1. 'group' conversations
-- ---------------------------------------------------------------------
alter table public.conversations drop constraint if exists conversations_type_check;
alter table public.conversations
  add constraint conversations_type_check
  check (type in ('direct', 'broadcast', 'department', 'group'));

alter table public.conversations
  drop constraint if exists conversations_group_needs_title;
alter table public.conversations
  add constraint conversations_group_needs_title
  check (type <> 'group' or nullif(btrim(title), '') is not null);

comment on constraint conversations_group_needs_title on public.conversations is
  'FR-MSG-08. A group thread has no "other participant" to name it after, so it always carries a title.';

create index if not exists messages_image_url_idx
  on public.messages (image_url)
  where image_url is not null;

-- ---------------------------------------------------------------------
-- 2. Group threads are two-way. can_access_conversation() already honours
-- participant rows for any conversation type (and gives org staff standing
-- access), so only the posting rule changes: non-staff may now post into
-- 'direct' AND 'group' conversations they can access. Broadcast/department
-- remain admin-post-only.
-- ---------------------------------------------------------------------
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
        where c.id = conversation_id and c.type in ('direct', 'group')
      )
    )
  );

-- ---------------------------------------------------------------------
-- 3. Attachment storage. Two path shapes now exist:
--     {org}/{conversation_id}/{file}  — uploaded from inside a thread
--     {org}/bulk/{file}               — uploaded once by an admin for a bulk send
-- The old policies cast the second segment to uuid, which would raise on
-- "bulk"; the cast is now guarded.
-- ---------------------------------------------------------------------
create or replace function public.can_read_message_attachment(p_path text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.messages m
    where m.image_url = p_path
      and public.can_access_conversation(m.conversation_id)
  );
$$;

comment on function public.can_read_message_attachment(text) is
  'FR-MSG-10. True when the caller can read at least one message that references this storage path — how recipients of a bulk send read the single shared upload.';

revoke all on function public.can_read_message_attachment(text) from public, anon;
grant execute on function public.can_read_message_attachment(text) to authenticated;

drop policy if exists "message_attachments_select" on storage.objects;
create policy "message_attachments_select"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'message-attachments'
    and (
      -- thread uploads: governed by the thread they were uploaded into
      ((storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        and public.can_access_conversation(((storage.foldername(name))[2])::uuid))
      -- bulk uploads: the staff member's own organization, or any reader of a message that uses the file
      or ((storage.foldername(name))[2] = 'bulk'
        and (storage.foldername(name))[1] = public.current_org_id()::text
        and public.is_org_staff())
      or public.can_read_message_attachment(name)
      or public.is_super_admin()
    )
  );

drop policy if exists "message_attachments_insert" on storage.objects;
create policy "message_attachments_insert"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'message-attachments'
    and (storage.foldername(name))[1] = public.current_org_id()::text
    and (
      ((storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        and public.can_access_conversation(((storage.foldername(name))[2])::uuid))
      or ((storage.foldername(name))[2] = 'bulk' and public.is_org_staff())
    )
  );

-- ---------------------------------------------------------------------
-- 4. Notifications: group threads notify every other active participant
-- (same as direct). Otherwise identical to 0019's version.
-- ---------------------------------------------------------------------
create or replace function public.notify_on_message_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_fanout_cap constant integer := 500;
  v_conv        record;
  v_sender_name text;
  v_preview     text;
begin
  begin
    select id, organization_id, type, department_id, title
    into v_conv
    from public.conversations where id = new.conversation_id;

    select full_name into v_sender_name from public.profiles where id = new.sender_id;
    v_sender_name := coalesce(v_sender_name, 'Someone');
    v_preview := public.message_preview_text(new.body, new.image_url);

    if v_conv.type in ('direct', 'group') then
      insert into public.notifications (organization_id, profile_id, type, title, body, link)
      select v_conv.organization_id,
             cp.profile_id,
             'new_message',
             case when v_conv.type = 'group'
                  then coalesce(nullif(btrim(v_conv.title), ''), 'Group message')
                  else format('New message from %s', v_sender_name) end,
             case when v_conv.type = 'group' then v_sender_name || ': ' || v_preview else v_preview end,
             case when p.role = 'employee'
                  then '/me/messages/' || v_conv.id::text
                  else '/admin/messages/' || v_conv.id::text end
      from public.conversation_participants cp
      join public.profiles p on p.id = cp.profile_id
      where cp.conversation_id = v_conv.id
        and cp.profile_id <> new.sender_id
        and p.status = 'active';
    else
      insert into public.notifications (organization_id, profile_id, type, title, body, link)
      select v_conv.organization_id,
             p.id,
             'new_message',
             coalesce(nullif(btrim(v_conv.title), ''), case when v_conv.type = 'department' then 'Department message' else 'Announcement' end),
             v_sender_name || ': ' || v_preview,
             '/me/messages/' || v_conv.id::text
      from public.profiles p
      where p.organization_id = v_conv.organization_id
        and p.role = 'employee'
        and p.status = 'active'
        and p.id <> new.sender_id
        and (
          v_conv.type = 'broadcast'
          or (v_conv.department_id is not null and p.department_id = v_conv.department_id)
        )
      order by p.id
      limit v_fanout_cap;
    end if;
  exception when others then
    raise warning 'notify_on_message_insert failed for message %: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- 5. Internal helper: find-or-create the direct thread between an admin and
-- an employee. Same pair-key logic as start_direct_conversation() (0018)
-- but with the caller's identity passed in, so one transaction can do many.
-- Not callable by clients.
-- ---------------------------------------------------------------------
create or replace function public.direct_thread_for(p_org uuid, p_admin uuid, p_employee uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_key text := least(p_admin::text, p_employee::text) || ':' || greatest(p_admin::text, p_employee::text);
  v_id  uuid;
begin
  select id into v_id from public.conversations where direct_pair_key = v_key;
  if v_id is null then
    insert into public.conversations (organization_id, type, created_by, direct_pair_key)
    values (p_org, 'direct', p_admin, v_key)
    on conflict (direct_pair_key) where direct_pair_key is not null do nothing
    returning id into v_id;
    if v_id is null then
      select id into v_id from public.conversations where direct_pair_key = v_key;
    end if;
  end if;

  insert into public.conversation_participants (conversation_id, profile_id)
  values (v_id, p_admin), (v_id, p_employee)
  on conflict (conversation_id, profile_id) do nothing;
  return v_id;
end;
$$;

revoke all on function public.direct_thread_for(uuid, uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 6. send_bulk_message() — FR-MSG-06..10
-- Returns {mode, recipient_count, conversation_id | conversation_ids}.
-- ---------------------------------------------------------------------
create or replace function public.send_bulk_message(
  p_recipient_ids     uuid[],
  p_body              text,
  p_image_path        text    default null,
  p_as_group          boolean default false,
  p_group_title       text    default null,
  p_selection_summary text    default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c_cap   constant integer := 200;
  v_me    record;
  v_ids   uuid[];
  v_n     integer;
  v_valid integer;
  v_body  text := nullif(btrim(coalesce(p_body, '')), '');
  v_batch uuid := gen_random_uuid();
  v_conv  uuid;
  v_convs uuid[] := '{}';
  v_title text;
  r       uuid;
begin
  if auth.uid() is null then
    raise exception 'You need to be signed in to send messages.' using errcode = '28000';
  end if;

  select id, organization_id, role, status into v_me from public.profiles where id = auth.uid();
  if not found or v_me.status <> 'active' then
    raise exception 'Your account is not active.' using errcode = '42501';
  end if;
  if v_me.role not in ('org_admin', 'hr_admin', 'super_admin') then
    raise exception 'Only admins can message several people at once.' using errcode = '42501';
  end if;

  -- de-duplicate, drop nulls and the sender themselves
  select coalesce(array_agg(distinct x), '{}') into v_ids
  from unnest(coalesce(p_recipient_ids, '{}')) x
  where x is not null and x <> v_me.id;
  v_n := cardinality(v_ids);

  if v_n = 0 then
    raise exception 'Choose at least one recipient.' using errcode = '22023';
  end if;
  if v_n > c_cap then
    raise exception 'You can message at most % people at once (you chose %).', c_cap, v_n using errcode = '22023';
  end if;
  if v_body is null and p_image_path is null then
    raise exception 'Write a message or attach an image.' using errcode = '22023';
  end if;
  if p_image_path is not null
     and (p_image_path not like (v_me.organization_id::text || '/bulk/%') or p_image_path like '%..%') then
    raise exception 'That attachment is not valid for a bulk message.' using errcode = '22023';
  end if;

  select count(*) into v_valid
  from public.profiles
  where id = any (v_ids)
    and organization_id = v_me.organization_id
    and role = 'employee'
    and status = 'active';
  if v_valid <> v_n then
    raise exception '% of the chosen recipients are not active employees of your organization. Refresh the list and try again.',
      v_n - v_valid using errcode = '42501';
  end if;

  if p_as_group then
    v_title := coalesce(nullif(btrim(p_group_title), ''), format('Group message (%s people)', v_n + 1));
    insert into public.conversations (organization_id, type, title, created_by)
    values (v_me.organization_id, 'group', left(v_title, 120), v_me.id)
    returning id into v_conv;

    insert into public.conversation_participants (conversation_id, profile_id)
    select v_conv, x from unnest(v_ids || v_me.id) x;

    insert into public.messages (conversation_id, organization_id, sender_id, body, image_url)
    values (v_conv, v_me.organization_id, v_me.id, v_body, p_image_path);

    v_convs := array[v_conv];
  else
    foreach r in array v_ids loop
      v_conv := public.direct_thread_for(v_me.organization_id, v_me.id, r);
      insert into public.messages (conversation_id, organization_id, sender_id, body, image_url)
      values (v_conv, v_me.organization_id, v_me.id, v_body, p_image_path);
      v_convs := v_convs || v_conv;
    end loop;
  end if;

  insert into public.audit_log (organization_id, actor_id, action, target_table, target_id, metadata)
  values (
    v_me.organization_id, v_me.id, 'bulk_message_sent', 'bulk_message',
    case when p_as_group then v_conv else v_batch end,
    jsonb_build_object(
      'mode', case when p_as_group then 'group' else 'individual' end,
      'recipient_count', v_n,
      'selection', left(coalesce(p_selection_summary, ''), 300),
      'has_image', p_image_path is not null,
      'conversation_id', case when p_as_group then v_conv end
    )
  );

  return jsonb_build_object(
    'mode', case when p_as_group then 'group' else 'individual' end,
    'recipient_count', v_n,
    'conversation_id', case when p_as_group then v_conv end,
    'conversation_ids', to_jsonb(v_convs)
  );
end;
$$;

comment on function public.send_bulk_message(uuid[], text, text, boolean, text, text) is
  'FR-MSG-06..10. One message to many employees: individual direct threads (default) or one group thread. Validates every recipient server-side, caps at 200, all-or-nothing, one audit_log row per send.';

revoke all on function public.send_bulk_message(uuid[], text, text, boolean, text, text) from public, anon;
grant execute on function public.send_bulk_message(uuid[], text, text, boolean, text, text) to authenticated;
