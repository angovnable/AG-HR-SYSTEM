-- 0006_messaging.sql
-- Phase 5 — Communication & Notifications
-- (FR-COM-01 to FR-COM-05, FR-NOT-01 to FR-NOT-04)
--
-- Two independent feature areas share one migration because FR-NOT's
-- "notification center" is naturally implemented as triggers on tables
-- from earlier phases (deductions, leave_requests) writing into the new
-- notifications table below — it isn't really about messaging at all,
-- it just ships alongside it because the Development Guide groups them
-- under one phase.
--
-- ---------------------------------------------------------------------
-- Part A — Messaging (FR-COM-01 to 05)
-- ---------------------------------------------------------------------
--
-- Three conversation shapes, one table, discriminated by `type`:
--   'direct'     — exactly one Admin (org_admin/hr_admin/super_admin) and
--                   one Employee. Membership is explicit, via
--                   conversation_participants (FR-COM-01).
--   'broadcast'  — Admin -> every Employee in the organization. No
--                   per-employee participant rows are created; visibility
--                   is computed at query/RLS time from organization_id
--                   alone, so an employee who joins after the broadcast
--                   was sent still sees the full history (FR-COM-02).
--   'department' — Admin -> every Employee in one department. Same
--                   reasoning as broadcast, filtered additionally by
--                   profiles.department (FR-COM-02).
-- conversation_participants is therefore only ever populated for
-- 'direct' conversations — it is a membership list, not a delivery log.
create table public.conversations (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references public.organizations (id),
  type              text not null check (type in ('direct', 'broadcast', 'department')),
  department        text, -- only set (and only meaningful) when type = 'department'
  title             text, -- display label; required for broadcast/department, derived from the other participant's name for direct threads in the UI
  created_by        uuid not null references public.profiles (id),
  created_at        timestamptz not null default now(),

  constraint conversations_department_only_for_department_type
    check (type = 'department' or department is null)
);

comment on table public.conversations is
  'FR-COM-01/02. direct conversations use conversation_participants for membership; broadcast/department conversations compute visibility from organization_id/department directly (see can_access_conversation()) rather than maintaining a participant row per employee, so the roster can change without touching message history.';

create table public.conversation_participants (
  id                uuid primary key default gen_random_uuid(),
  conversation_id   uuid not null references public.conversations (id) on delete cascade,
  profile_id        uuid not null references public.profiles (id),
  created_at        timestamptz not null default now(),

  unique (conversation_id, profile_id)
);

create table public.messages (
  id                uuid primary key default gen_random_uuid(),
  conversation_id   uuid not null references public.conversations (id) on delete cascade,
  organization_id   uuid not null references public.organizations (id), -- denormalized from conversations for a single-table RLS check, same convention as attendance_days/deductions carrying employee_id's org
  sender_id         uuid not null references public.profiles (id),
  body              text,
  image_url         text, -- FR-COM-04: path within the 'message-attachments' storage bucket, not a signed URL (the UI resolves a fresh signed URL for display)
  created_at        timestamptz not null default now(),

  constraint messages_body_or_image check (body is not null or image_url is not null)
);

comment on table public.messages is
  'FR-COM-01/02/04. One row per message, in either a direct, broadcast, or department conversation. FR-COM-03 (near-real-time delivery) is a client-side Supabase Realtime subscription on this table, not a schema concern — see the publication grant below.';

create index messages_conversation_created_idx on public.messages (conversation_id, created_at);

-- ---------------------------------------------------------------------
-- can_access_conversation() — FR-COM-05's single source of truth.
-- SECURITY DEFINER so it can read conversation_participants/profiles
-- regardless of the caller's own RLS visibility into those tables, same
-- justification as is_super_admin()/is_org_staff() in Phase 1. Used by
-- conversations, conversation_participants, and messages RLS below, and
-- by the storage.objects policy for message attachments — one place to
-- get FR-COM-05 right, not four.
-- ---------------------------------------------------------------------
create or replace function public.can_access_conversation(p_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    public.is_super_admin()
    or exists (
      select 1
      from public.conversations c
      where c.id = p_conversation_id
        and c.organization_id = public.current_org_id()
        and (
          -- Org Admin / HR Administrator: standing visibility into every
          -- conversation in their own organization (FR-COM-05's
          -- "role-based access rules agreed with the Client" — the
          -- confirmed-decision default here is "org staff can see all",
          -- since they're the ones fielding sick notes/attachments).
          public.is_org_staff()
          -- direct: explicit membership.
          or exists (
            select 1 from public.conversation_participants cp
            where cp.conversation_id = c.id and cp.profile_id = auth.uid()
          )
          -- broadcast: every member of the organization.
          or c.type = 'broadcast'
          -- department: every member of the organization in that department.
          or (c.type = 'department' and c.department = (
            select p.department from public.profiles p where p.id = auth.uid()
          ))
        )
    );
$$;

comment on function public.can_access_conversation(uuid) is
  'FR-COM-05. Referenced from conversations/conversation_participants/messages RLS and the message-attachments storage policy — the one place conversation visibility is defined.';

alter table public.conversations enable row level security;
alter table public.conversation_participants enable row level security;
alter table public.messages enable row level security;

create policy "conversations_select"
  on public.conversations
  for select
  to authenticated
  using (public.can_access_conversation(id));

create policy "conversations_insert"
  on public.conversations
  for insert
  to authenticated
  with check (
    public.is_super_admin()
    or (
      organization_id = public.current_org_id()
      and (
        -- Any org member can start a direct conversation (an employee
        -- messaging Admin first is FR-COM-01, not an Admin-only action).
        type = 'direct'
        -- Only org staff can start a broadcast/department channel.
        or (type in ('broadcast', 'department') and public.is_org_staff())
      )
    )
  );

-- No update/delete policy on conversations — a conversation's type/
-- department is fixed at creation; nothing in the SRS calls for editing
-- or deleting a thread.

create policy "conversation_participants_select"
  on public.conversation_participants
  for select
  to authenticated
  using (public.can_access_conversation(conversation_id));

create policy "conversation_participants_insert"
  on public.conversation_participants
  for insert
  to authenticated
  with check (
    public.is_super_admin()
    or exists (
      select 1 from public.conversations c
      where c.id = conversation_id
        and c.organization_id = public.current_org_id()
        and c.type = 'direct'
    )
  );
  -- Membership rows are only ever inserted for 'direct' conversations,
  -- at creation time, by whichever side started the thread — see
  -- getOrCreateDirectConversation() in lib/messaging/actions.ts.

create policy "messages_select"
  on public.messages
  for select
  to authenticated
  using (public.can_access_conversation(conversation_id));

create policy "messages_insert"
  on public.messages
  for insert
  to authenticated
  with check (
    sender_id = auth.uid()
    and organization_id = public.current_org_id()
    and public.can_access_conversation(conversation_id)
    and (
      -- Only org staff can post into a broadcast/department channel;
      -- everyone who can already read a direct conversation can reply
      -- to it.
      public.is_org_staff()
      or exists (
        select 1 from public.conversations c
        where c.id = conversation_id and c.type = 'direct'
      )
    )
  );

-- No update/delete policy on messages — no edit/unsend feature in the
-- SRS; a sent message is permanent, same reasoning as deductions never
-- being hard-deleted.

-- Realtime (FR-COM-03): add messages to the default Supabase Realtime
-- publication so INSERTs stream to subscribed clients. RLS above still
-- applies to what a given client actually receives.
alter publication supabase_realtime add table public.messages;

-- ---------------------------------------------------------------------
-- message-attachments storage bucket (FR-COM-04). Path convention:
-- {organization_id}/{conversation_id}/{filename} — the first two path
-- segments are what the storage policies below check against, so
-- access to an attachment is governed by the same rules as the message
-- it belongs to, via can_access_conversation().
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('message-attachments', 'message-attachments', false)
on conflict (id) do nothing;

create policy "message_attachments_select"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'message-attachments'
    and public.can_access_conversation(((storage.foldername(name))[2])::uuid)
  );

create policy "message_attachments_insert"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'message-attachments'
    and (storage.foldername(name))[1] = public.current_org_id()::text
    and public.can_access_conversation(((storage.foldername(name))[2])::uuid)
  );

-- No update/delete storage policy — same "permanent once sent" reasoning
-- as the messages table itself.

-- ---------------------------------------------------------------------
-- Part B — Notifications (FR-NOT-01 to 04)
-- ---------------------------------------------------------------------
create table public.notifications (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references public.organizations (id),
  profile_id        uuid not null references public.profiles (id), -- recipient
  type              text not null check (type in ('deduction_applied', 'leave_reviewed', 'leave_pending', 'day_close_summary')),
  title             text not null,
  body              text not null,
  link              text, -- in-app path the notification should navigate to when tapped, e.g. '/me/payslip'
  read_at           timestamptz,
  created_at        timestamptz not null default now()
);

comment on table public.notifications is
  'FR-NOT-01 to 04. Populated entirely server-side, by triggers on deductions/leave_requests (see below) and by run_day_close()''s end-of-day summary pass — never inserted directly by client code, matching the "deductions are server-side only" reasoning from Phase 3.';

create index notifications_recipient_idx on public.notifications (profile_id, created_at desc) include (read_at);

alter table public.notifications enable row level security;

create policy "notifications_select"
  on public.notifications
  for select
  to authenticated
  using (public.is_super_admin() or (organization_id = public.current_org_id() and profile_id = auth.uid()));

create policy "notifications_update"
  on public.notifications
  for update
  to authenticated
  using (public.is_super_admin() or (organization_id = public.current_org_id() and profile_id = auth.uid()))
  with check (public.is_super_admin() or (organization_id = public.current_org_id() and profile_id = auth.uid()));
  -- The only client-driven write is "mark read" (setting read_at) —
  -- see markNotificationRead() in lib/notifications/actions.ts. There is
  -- deliberately no insert policy for `authenticated`: every row is
  -- written by a SECURITY DEFINER trigger/function below, never directly
  -- by a client, so a notification can't be forged to look like it came
  -- from the system.

alter publication supabase_realtime add table public.notifications;

-- Realtime here drives the notification-bell badge without polling —
-- same mechanism as messages above.

-- ---------------------------------------------------------------------
-- FR-NOT-01 — notify the Employee when a deduction is applied. Fires for
-- every insert (run_day_close()'s automatic late/absent rows AND an
-- Admin's manual-deduction action both go through this one trigger, so
-- there's a single place this rule lives).
-- ---------------------------------------------------------------------
create or replace function public.notify_on_deduction_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.notifications (organization_id, profile_id, type, title, body, link)
  values (
    new.organization_id,
    new.employee_id,
    'deduction_applied',
    'Deduction applied',
    format('KES %s deducted for %s on %s.', new.amount, new.deduction_type, to_char(new.work_date, 'DD Mon YYYY')),
    '/me/payslip'
  );
  return new;
end;
$$;

create trigger deductions_notify_on_insert
  after insert on public.deductions
  for each row execute function public.notify_on_deduction_insert();

-- ---------------------------------------------------------------------
-- FR-NOT-02 — notify the Employee once their leave request is decided.
-- ---------------------------------------------------------------------
create or replace function public.notify_on_leave_reviewed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status in ('approved', 'rejected') and old.status = 'pending' then
    insert into public.notifications (organization_id, profile_id, type, title, body, link)
    values (
      new.organization_id,
      new.employee_id,
      'leave_reviewed',
      case when new.status = 'approved' then 'Leave request approved' else 'Leave request rejected' end,
      format('Your leave request for %s to %s was %s.%s',
        to_char(new.start_date, 'DD Mon YYYY'), to_char(new.end_date, 'DD Mon YYYY'), new.status,
        case when new.admin_comment is not null then ' Comment: ' || new.admin_comment else '' end),
      '/me/leave'
    );
  end if;
  return new;
end;
$$;

create trigger leave_requests_notify_on_review
  after update on public.leave_requests
  for each row execute function public.notify_on_leave_reviewed();

-- ---------------------------------------------------------------------
-- FR-NOT-03 — notify Admins (org_admin/hr_admin of that organization) of
-- a new pending leave request awaiting approval.
-- ---------------------------------------------------------------------
create or replace function public.notify_admins_on_leave_pending()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_employee_name text;
  v_admin         record;
begin
  select full_name into v_employee_name from public.profiles where id = new.employee_id;

  for v_admin in
    select id from public.profiles
    where organization_id = new.organization_id
      and role in ('org_admin', 'hr_admin')
      and status = 'active'
  loop
    insert into public.notifications (organization_id, profile_id, type, title, body, link)
    values (
      new.organization_id,
      v_admin.id,
      'leave_pending',
      'Leave request awaiting approval',
      format('%s requested leave from %s to %s.', coalesce(v_employee_name, 'An employee'),
        to_char(new.start_date, 'DD Mon YYYY'), to_char(new.end_date, 'DD Mon YYYY')),
      '/admin/leave'
    );
  end loop;
  return new;
end;
$$;

create trigger leave_requests_notify_admins_on_pending
  after insert on public.leave_requests
  for each row execute function public.notify_admins_on_leave_pending();

-- ---------------------------------------------------------------------
-- FR-NOT-04 ("should", not "shall" — SRS's lower-priority wording) — an
-- end-of-day attendance summary for Admins. Folded into run_day_close()
-- itself (redefined here, same pattern 0005_leave.sql used to add the
-- leave-exemption check into this function) rather than a separate job,
-- so the summary always reflects exactly what that run just finalized —
-- no second pass that could see different data.
-- ---------------------------------------------------------------------
create or replace function public.run_day_close(p_work_date date default (current_date - 1))
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_employee      record;
  v_settings      record;
  v_day           record;
  v_daily_rate    numeric;
  v_hours_late    integer;
  v_amount        numeric;
  v_processed     integer := 0;
  v_absent_marked integer := 0;
  v_deductions    integer := 0;
  v_org           record;
  v_admin         record;
begin
  for v_employee in
    select p.*
    from public.profiles p
    where p.role = 'employee' and p.status = 'active' and p.work_location_id is not null
  loop
    select * into v_settings from public.organization_settings
      where organization_id = v_employee.organization_id;
    if not found then
      continue; -- shouldn't happen (every org gets a row via the trigger/backfill above), but skip defensively
    end if;

    if not (extract(dow from p_work_date)::int = any(v_settings.working_days_of_week)) then
      continue; -- not a working day per this organization's configured work week
    end if;

    select * into v_day from public.attendance_days
      where employee_id = v_employee.id and work_date = p_work_date;

    if not found then
      -- FR-ATT-06's deferred half: no clock-in recorded on a working day
      -- for an employee with a location assigned => Absent.
      insert into public.attendance_days (
        organization_id, employee_id, work_date, status, work_location_id
      ) values (
        v_employee.organization_id, v_employee.id, p_work_date, 'absent', v_employee.work_location_id
      )
      returning * into v_day;
      v_absent_marked := v_absent_marked + 1;
    end if;

    v_processed := v_processed + 1;

    if v_employee.base_salary is null then
      continue; -- attendance is finalized either way; just can't cost it without a salary on file
    end if;

    if v_day.status = 'absent' then
      if coalesce(v_settings.working_days_per_month, 0) = 0 then
        continue; -- misconfigured — divide-by-zero guard, skip rather than error the whole batch
      end if;
      v_daily_rate := round(v_employee.base_salary / v_settings.working_days_per_month, 2);
      insert into public.deductions (
        organization_id, employee_id, work_date, deduction_type, amount, attendance_day_id
      ) values (
        v_employee.organization_id, v_employee.id, p_work_date, 'absent', v_daily_rate, v_day.id
      )
      on conflict (employee_id, work_date, deduction_type) where deduction_type in ('late', 'absent') do nothing;
      v_deductions := v_deductions + 1;

    elsif v_day.status = 'late' then
      -- FR-PAY-02: floor(RAW minutes since official start / 60) full
      -- hours * rate — see late_minutes_since_start's comment above for
      -- why this uses the raw figure, not the grace-adjusted one.
      v_hours_late := floor(coalesce(v_day.late_minutes_since_start, 0) / 60.0);
      v_amount := v_hours_late * v_settings.late_deduction_rate_kes_per_hour;
      insert into public.deductions (
        organization_id, employee_id, work_date, deduction_type, amount, hours_late, attendance_day_id
      ) values (
        v_employee.organization_id, v_employee.id, p_work_date, 'late', v_amount, v_hours_late, v_day.id
      )
      on conflict (employee_id, work_date, deduction_type) where deduction_type in ('late', 'absent') do nothing;
      v_deductions := v_deductions + 1;
    end if;
  end loop;

  -- FR-NOT-04: one summary notification per organization that had at
  -- least one attendance_days row finalized for this date, sent to every
  -- org_admin/hr_admin in that organization. Grouped by organization_id
  -- rather than computed per-employee above, so the counts reflect the
  -- final state of the date's attendance_days table, including rows
  -- that already existed before this run (e.g. on_leave, or same-day
  -- manual overrides) — a true present/late/absent/on_leave breakdown,
  -- not just what this particular run touched.
  for v_org in
    select
      ad.organization_id,
      count(*) filter (where ad.status = 'on_time') as present_count,
      count(*) filter (where ad.status = 'late') as late_count,
      count(*) filter (where ad.status = 'absent') as absent_count,
      count(*) filter (where ad.status = 'on_leave') as on_leave_count
    from public.attendance_days ad
    where ad.work_date = p_work_date
    group by ad.organization_id
  loop
    for v_admin in
      select id from public.profiles
      where organization_id = v_org.organization_id
        and role in ('org_admin', 'hr_admin')
        and status = 'active'
    loop
      insert into public.notifications (organization_id, profile_id, type, title, body, link)
      values (
        v_org.organization_id,
        v_admin.id,
        'day_close_summary',
        format('Attendance summary for %s', to_char(p_work_date, 'DD Mon YYYY')),
        format('%s on time, %s late, %s absent, %s on leave.',
          v_org.present_count, v_org.late_count, v_org.absent_count, v_org.on_leave_count),
        '/admin'
      );
    end loop;
  end loop;

  return jsonb_build_object(
    'work_date', p_work_date,
    'employees_processed', v_processed,
    'absent_marked', v_absent_marked,
    'deductions_recorded', v_deductions
  );
end;
$$;

comment on function public.run_day_close(date) is
  'The FR-PAY-03 "automatically at end of each working day" job, extended in 0006_messaging.sql to also send the FR-NOT-04 end-of-day summary. Idempotent for the deduction/attendance side (ON CONFLICT ... DO NOTHING on the auto-deduction unique index, never re-marks an existing attendance_days row); the summary notification is NOT idempotent — re-running run_day_close() for the same date will send a duplicate summary to every Admin. That is an accepted tradeoff of folding the summary into this function rather than tracking "already notified for this date" separately; see supabase/cron-setup.sql for why a missed/duplicate cron run is otherwise treated as a non-issue.';

revoke all on function public.run_day_close(date) from public;
revoke all on function public.run_day_close(date) from authenticated;
grant execute on function public.run_day_close(date) to service_role;
-- Re-grant service_role-only access, same as the original Phase 3
-- definition — CREATE OR REPLACE preserves a function's existing grants
-- in Postgres, but this is kept explicit so that fact is never load-
-- bearing/implicit.
