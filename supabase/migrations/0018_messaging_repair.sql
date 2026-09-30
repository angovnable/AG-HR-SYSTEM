-- 0018_messaging_repair.sql
-- Phase 16 — Messaging Repair & Realtime Verification
-- (FR-MSG-01 to FR-MSG-05, Development Guide Extension 2)
--
-- Root causes this migration addresses (each reproduced against a scratch
-- database built from migrations 0001-0017; see docs/phase-16-messaging-repair.md):
--
--   1. An Employee could not START a thread. getOrCreateDirectConversation()
--      inserted a conversation and read it back in the same statement, but
--      conversations_select -> can_access_conversation() requires the caller
--      to already be a participant (participants were inserted afterwards),
--      and only org staff pass via is_org_staff(). Result:
--        new row violates row-level security policy for table "conversations"
--
--   2. An Employee could not even PICK an Admin. profiles_select lets a plain
--      employee read only their own row (and their direct reports), so the
--      "Message Admin" picker queried profiles and got zero rows, rendering
--      "No Admin is set up to message yet." The same policy blanked the other
--      party's name in every thread ("Direct message" / "Unknown").
--
--   3. "One direct thread per pair" was application-level only, and the lookup
--      only inspected the caller's FIRST direct conversation, so an Admin with
--      several threads created duplicates.
--
--   4. No notification for new messages; the inbox had no realtime signal and
--      ordered by thread creation time rather than last activity.
--
-- Design: rather than loosening profiles/conversations RLS, the client gets
-- narrow SECURITY DEFINER functions that encode exactly the rules we want
-- (same pattern as is_org_staff()/can_access_conversation()). Direct threads
-- can ONLY be created through start_direct_conversation().

-- ---------------------------------------------------------------------
-- 1. Schema: pair key + last-activity columns
-- ---------------------------------------------------------------------
alter table public.conversations
  add column if not exists direct_pair_key      text,
  add column if not exists last_message_at      timestamptz,
  add column if not exists last_message_preview text;

comment on column public.conversations.direct_pair_key is
  'FR-MSG-02. For type = ''direct'' only: least(a,b)::text || '':'' || greatest(a,b)::text over the two participant profile ids. The partial unique index below is the database-level guarantee of one direct thread per pair. Legacy duplicate threads (created by the old application-level lookup) keep a NULL key so no history is touched; the oldest thread per pair is canonical.';
comment on column public.conversations.last_message_at is
  'FR-MSG-04. Denormalized by messages_touch_conversation so the inbox can order by last activity and show a preview without reading every message.';

alter table public.conversations
  drop constraint if exists conversations_pair_key_only_for_direct;
alter table public.conversations
  add constraint conversations_pair_key_only_for_direct
  check (type = 'direct' or direct_pair_key is null);

-- Backfill the pair key: exactly-two-participant direct threads only, oldest
-- thread per pair wins (duplicates and half-created threads stay NULL).
with pairs as (
  select cp.conversation_id,
         min(cp.profile_id::text) as a,
         max(cp.profile_id::text) as b,
         count(*)                 as n
  from public.conversation_participants cp
  join public.conversations c on c.id = cp.conversation_id and c.type = 'direct'
  group by cp.conversation_id
), ranked as (
  select p.conversation_id,
         p.a || ':' || p.b as key,
         row_number() over (partition by p.a, p.b order by c.created_at, c.id) as rn
  from pairs p
  join public.conversations c on c.id = p.conversation_id
  where p.n = 2
)
update public.conversations c
set direct_pair_key = r.key
from ranked r
where r.conversation_id = c.id and r.rn = 1 and c.direct_pair_key is null;

create unique index if not exists conversations_direct_pair_key_uniq
  on public.conversations (direct_pair_key)
  where direct_pair_key is not null;

-- Shared by the backfill below, the trigger, and (by convention) the
-- TypeScript messagePreview() helper — keep the three in step.
create or replace function public.message_preview_text(p_body text, p_image_url text)
returns text
language sql
immutable
as $$
  select case
    when nullif(btrim(coalesce(p_body, '')), '') is not null then
      case when char_length(p_body) > 80 then left(p_body, 79) || '…' else p_body end
    when p_image_url is not null then '📷 Image'
    else ''
  end;
$$;

update public.conversations c
set last_message_at = m.created_at,
    last_message_preview = public.message_preview_text(m.body, m.image_url)
from (
  select distinct on (conversation_id) conversation_id, created_at, body, image_url
  from public.messages
  order by conversation_id, created_at desc
) m
where m.conversation_id = c.id;

create index if not exists conversations_org_activity_idx
  on public.conversations (organization_id, coalesce(last_message_at, created_at) desc);

create or replace function public.messages_touch_conversation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.conversations
  set last_message_at = new.created_at,
      last_message_preview = public.message_preview_text(new.body, new.image_url)
  where id = new.conversation_id;
  return new;
end;
$$;

drop trigger if exists messages_touch_conversation on public.messages;
create trigger messages_touch_conversation
  after insert on public.messages
  for each row execute function public.messages_touch_conversation();

-- ---------------------------------------------------------------------
-- 2. start_direct_conversation() — FR-MSG-01/02/03
-- Validates both parties, finds-or-creates the thread, inserts both
-- participant rows atomically. Encodes the confirmed who-can-message-whom
-- rule: Admins start threads with Employees; Employees start threads with
-- Admins (org_admin/hr_admin) only; employee-to-employee is out of scope.
-- ---------------------------------------------------------------------
create or replace function public.start_direct_conversation(p_other_profile_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me    record;
  v_other record;
  v_key   text;
  v_id    uuid;
begin
  if auth.uid() is null then
    raise exception 'You need to be signed in to send messages.' using errcode = '28000';
  end if;

  select id, organization_id, role, status into v_me
  from public.profiles where id = auth.uid();
  if not found or v_me.status <> 'active' then
    raise exception 'Your account is not active.' using errcode = '42501';
  end if;

  if p_other_profile_id is null or p_other_profile_id = v_me.id then
    raise exception 'Choose someone else to message.' using errcode = '22023';
  end if;

  select id, organization_id, role, status into v_other
  from public.profiles where id = p_other_profile_id;
  if not found
     or v_other.status <> 'active'
     or v_other.organization_id <> v_me.organization_id then
    raise exception 'That person is not available to message.' using errcode = '42501';
  end if;

  if v_me.role in ('org_admin', 'hr_admin', 'super_admin') then
    if v_other.role <> 'employee' then
      raise exception 'Admins can start conversations with employees only.' using errcode = '42501';
    end if;
  elsif v_me.role = 'employee' then
    if v_other.role not in ('org_admin', 'hr_admin') then
      raise exception 'Employees can message Admin only.' using errcode = '42501';
    end if;
  else
    raise exception 'Your role cannot start conversations.' using errcode = '42501';
  end if;

  v_key := least(v_me.id::text, v_other.id::text) || ':' || greatest(v_me.id::text, v_other.id::text);

  select id into v_id from public.conversations where direct_pair_key = v_key;
  if v_id is null then
    insert into public.conversations (organization_id, type, created_by, direct_pair_key)
    values (v_me.organization_id, 'direct', v_me.id, v_key)
    on conflict (direct_pair_key) where direct_pair_key is not null do nothing
    returning id into v_id;

    if v_id is null then -- lost a race with a concurrent starter; take theirs
      select id into v_id from public.conversations where direct_pair_key = v_key;
    end if;
  end if;

  insert into public.conversation_participants (conversation_id, profile_id)
  values (v_id, v_me.id), (v_id, v_other.id)
  on conflict (conversation_id, profile_id) do nothing;

  return v_id;
end;
$$;

comment on function public.start_direct_conversation(uuid) is
  'FR-MSG-01/02/03. The ONLY way to create a direct thread (client inserts into conversations/conversation_participants for type direct are no longer permitted). Idempotent per pair.';

revoke all on function public.start_direct_conversation(uuid) from public, anon;
grant execute on function public.start_direct_conversation(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 3. list_message_contacts() — who the caller may start a thread with.
-- profiles_select hides other people's rows from a plain employee, so the
-- picker reads through this function instead of loosening that policy.
-- ---------------------------------------------------------------------
create or replace function public.list_message_contacts()
returns table (id uuid, full_name text, job_title text, department text, role text)
language sql
stable
security definer
set search_path = public
as $$
  select p.id, p.full_name, p.job_title, p.department, p.role
  from public.profiles me
  join public.profiles p
    on p.organization_id = me.organization_id
   and p.status = 'active'
   and p.id <> me.id
  where me.id = auth.uid()
    and me.status = 'active'
    and (
      (me.role in ('org_admin', 'hr_admin', 'super_admin') and p.role = 'employee')
      or (me.role = 'employee' and p.role in ('org_admin', 'hr_admin'))
    )
  order by p.full_name;
$$;

revoke all on function public.list_message_contacts() from public, anon;
grant execute on function public.list_message_contacts() to authenticated;

-- ---------------------------------------------------------------------
-- 4. conversation_people() — display names for thread participants (and,
-- optionally, everyone who has posted) in conversations the caller can
-- access. Names only; conversations the caller cannot access yield no rows.
-- ---------------------------------------------------------------------
create or replace function public.conversation_people(
  p_conversation_ids uuid[],
  p_include_senders boolean default false
)
returns table (conversation_id uuid, profile_id uuid, full_name text)
language sql
stable
security definer
set search_path = public
as $$
  with allowed as (
    select x as id
    from unnest(p_conversation_ids[1:1000]) as x
    where public.can_access_conversation(x)
  )
  select a.id, p.id, p.full_name
  from allowed a
  join public.conversation_participants cp on cp.conversation_id = a.id
  join public.profiles p on p.id = cp.profile_id
  union
  select m.conversation_id, p.id, p.full_name
  from allowed a
  join (
    select distinct conversation_id, sender_id
    from public.messages
    where p_include_senders and conversation_id in (select id from allowed)
  ) m on m.conversation_id = a.id
  join public.profiles p on p.id = m.sender_id;
$$;

revoke all on function public.conversation_people(uuid[], boolean) from public, anon;
grant execute on function public.conversation_people(uuid[], boolean) to authenticated;

-- ---------------------------------------------------------------------
-- 5. Policies — re-asserted (same defensive idea as 0010) and tightened.
-- Direct threads are created only via start_direct_conversation(), so the
-- client-side insert paths for them are closed.
-- ---------------------------------------------------------------------
alter table public.conversations enable row level security;
alter table public.conversation_participants enable row level security;
alter table public.messages enable row level security;

drop policy if exists "conversations_select" on public.conversations;
create policy "conversations_select"
  on public.conversations
  for select
  to authenticated
  using (public.can_access_conversation(id));

drop policy if exists "conversations_insert" on public.conversations;
create policy "conversations_insert"
  on public.conversations
  for insert
  to authenticated
  with check (
    public.is_super_admin()
    or (
      organization_id = public.current_org_id()
      and type in ('broadcast', 'department')
      and public.is_org_staff()
    )
  );

drop policy if exists "conversation_participants_select" on public.conversation_participants;
create policy "conversation_participants_select"
  on public.conversation_participants
  for select
  to authenticated
  using (public.can_access_conversation(conversation_id));

drop policy if exists "conversation_participants_insert" on public.conversation_participants;
-- (no replacement: participant rows are written only by start_direct_conversation())

drop policy if exists "messages_select" on public.messages;
create policy "messages_select"
  on public.messages
  for select
  to authenticated
  using (public.can_access_conversation(conversation_id));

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

drop policy if exists "message_attachments_select" on storage.objects;
create policy "message_attachments_select"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'message-attachments'
    and public.can_access_conversation(((storage.foldername(name))[2])::uuid)
  );

drop policy if exists "message_attachments_insert" on storage.objects;
create policy "message_attachments_insert"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'message-attachments'
    and (storage.foldername(name))[1] = public.current_org_id()::text
    and public.can_access_conversation(((storage.foldername(name))[2])::uuid)
  );

-- ---------------------------------------------------------------------
-- 6. Realtime — make publication membership explicit and idempotent
-- (0006 added both tables, but "in the migration file" is not proof it is
-- applied in production).
-- ---------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['messages', 'notifications'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------
-- 7. new_message notifications — FR-MSG-05
-- ---------------------------------------------------------------------
alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type in (
    'deduction_applied', 'leave_reviewed', 'leave_pending', 'day_close_summary',
    'document_expiring', 'contract_expiring', 'new_message'
  ));

-- Direct: the other participant(s). Broadcast/department: one row per
-- active Employee recipient (department matching is by profiles.department
-- text today; Phase 17 switches it to department_id together with
-- can_access_conversation()).
--
-- COST: a broadcast/department message writes one notifications row per
-- recipient inside the sender's transaction, capped at v_fanout_cap (500)
-- per message. Recipients beyond the cap still see the message live in
-- their inbox/thread (visibility is computed, not delivered) — they only
-- miss the bell entry. Raise the cap here if an organization outgrows it.
--
-- A failure while fanning out must never block the message itself, so the
-- fan-out runs in its own exception block and downgrades errors to a WARNING.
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
    select id, organization_id, type, department, title
    into v_conv
    from public.conversations where id = new.conversation_id;

    select full_name into v_sender_name from public.profiles where id = new.sender_id;
    v_sender_name := coalesce(v_sender_name, 'Someone');
    v_preview := public.message_preview_text(new.body, new.image_url);

    if v_conv.type = 'direct' then
      insert into public.notifications (organization_id, profile_id, type, title, body, link)
      select v_conv.organization_id,
             cp.profile_id,
             'new_message',
             format('New message from %s', v_sender_name),
             v_preview,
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
        and (v_conv.type = 'broadcast' or p.department = v_conv.department)
      order by p.id
      limit v_fanout_cap;
    end if;
  exception when others then
    raise warning 'notify_on_message_insert failed for message %: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;

drop trigger if exists messages_notify_on_insert on public.messages;
create trigger messages_notify_on_insert
  after insert on public.messages
  for each row execute function public.notify_on_message_insert();
