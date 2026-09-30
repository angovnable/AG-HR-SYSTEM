-- 0019_department_unification.sql
-- Phase 17 — Department Unification & Employee Record Editing
-- (FR-EMP-01 to FR-EMP-07, Development Guide Extension 2)
--
-- The problem this migration fixes ("department split-brain"):
--   Phase 8 (0011) added profiles.department_id but deliberately left the
--   free-text profiles.department in place, because messaging channels and
--   reports still read it. Since then "Add employee" wrote the text, the
--   employee edit form wrote the ID, and department channels
--   (can_access_conversation) matched on the text — so reallocating someone
--   did NOT change which department channel they could see.
--
-- What this migration does:
--   1. Backfills: every distinct legacy department text (employees and
--      department channels) becomes / maps to a departments row and sets
--      department_id. Nothing is guessed: ambiguous values are left alone
--      and listed in department_backfill_report.
--   2. Adds conversations.department_id and re-points the three database
--      consumers of the text (can_access_conversation, notify_on_message_
--      insert, list_message_contacts) at department_id.
--   3. Freezes the legacy text columns as read-only for one release.
--   4. employee_department_history (append-only) + a trigger that writes it,
--      and an audit_log entry, on EVERY department_id change, plus
--      employee_department_on() for "department as it was on date X".
--   5. Closes two privilege gaps on profiles: only an Org Admin (or Super
--      Admin) may change a role, and an employee can no longer rewrite their
--      own name / salary / work location through the API.
--   6. update_employee_record(): the single atomic write path behind the
--      complete employee edit screen.
--
-- Rollout: apply this migration and deploy the matching application build
-- together. The freeze trigger (section 3) keeps an old build from silently
-- losing department data during the gap, but the old "Add employee" form
-- will only be able to attach an employee to a department whose name
-- already exists.

-- ---------------------------------------------------------------------
-- 0. Backfill report
-- ---------------------------------------------------------------------
create table public.department_backfill_report (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id),
  issue            text not null check (issue in (
                     'department_created',            -- informational
                     'ambiguous_existing_departments', -- needs an admin decision
                     'id_text_mismatch'               -- informational; department_id wins
                   )),
  legacy_value     text,
  profile_id       uuid references public.profiles (id),
  conversation_id  uuid references public.conversations (id),
  detail           text,
  created_at       timestamptz not null default now()
);

comment on table public.department_backfill_report is
  'FR-EMP-01. Written once by migration 0019. Nothing is guessed during the legacy-department backfill: values that matched several existing departments are left unassigned (profile/conversation department_id stays NULL) and listed here so an admin can assign them on the employee edit screen. Rows of kind department_created/id_text_mismatch are informational.';

alter table public.department_backfill_report enable row level security;

create policy "department_backfill_report_select"
  on public.department_backfill_report
  for select
  to authenticated
  using (
    public.is_super_admin()
    or (organization_id = public.current_org_id() and public.is_org_staff())
  );
-- No insert/update/delete policy: written only by this migration.

-- ---------------------------------------------------------------------
-- 1. conversations.department_id
-- ---------------------------------------------------------------------
alter table public.conversations
  add column if not exists department_id uuid references public.departments (id);

create index if not exists conversations_department_id_idx
  on public.conversations (department_id)
  where department_id is not null;

comment on column public.conversations.department_id is
  'FR-EMP-03. For type = ''department'': the department whose CURRENT members can see the channel (live membership — a moved employee loses the old channel and gains the new one immediately). The legacy text column conversations.department is no longer written.';

-- ---------------------------------------------------------------------
-- 2. Backfill legacy department text -> departments / department_id
-- Matching is case- and whitespace-insensitive ("Sales", "sales ", "SALES"
-- are one department); the most common spelling names a new department.
-- ---------------------------------------------------------------------
do $$
declare
  g        record;
  v_ids    uuid[];
  v_dept   uuid;
  v_name   text;
  v_people int;
begin
  for g in
    select organization_id, norm
    from (
      select organization_id, lower(btrim(department)) as norm
      from public.profiles
      where department_id is null and nullif(btrim(department), '') is not null
      union all
      select organization_id, lower(btrim(department))
      from public.conversations
      where type = 'department' and department_id is null and nullif(btrim(department), '') is not null
    ) s
    group by organization_id, norm
    order by organization_id, norm
  loop
    select array_agg(id order by created_at, id)
    into v_ids
    from public.departments
    where organization_id = g.organization_id and lower(btrim(name)) = g.norm;

    if coalesce(cardinality(v_ids), 0) > 1 then
      -- Several existing departments differ only by case/whitespace. Do not
      -- guess which one is meant.
      insert into public.department_backfill_report
        (organization_id, issue, legacy_value, profile_id, detail)
      select p.organization_id, 'ambiguous_existing_departments', p.department, p.id,
             format('Legacy value matches %s existing departments; left unassigned.', cardinality(v_ids))
      from public.profiles p
      where p.organization_id = g.organization_id
        and p.department_id is null
        and lower(btrim(p.department)) = g.norm;

      insert into public.department_backfill_report
        (organization_id, issue, legacy_value, conversation_id, detail)
      select c.organization_id, 'ambiguous_existing_departments', c.department, c.id,
             format('Legacy value matches %s existing departments; channel left unassigned.', cardinality(v_ids))
      from public.conversations c
      where c.organization_id = g.organization_id
        and c.type = 'department'
        and c.department_id is null
        and lower(btrim(c.department)) = g.norm;
      continue;
    elsif coalesce(cardinality(v_ids), 0) = 1 then
      v_dept := v_ids[1];
    else
      select v into v_name
      from (
        select btrim(department) as v, count(*) as c
        from (
          select department from public.profiles
          where organization_id = g.organization_id and department_id is null
            and lower(btrim(department)) = g.norm
          union all
          select department from public.conversations
          where organization_id = g.organization_id and type = 'department' and department_id is null
            and lower(btrim(department)) = g.norm
        ) u
        group by btrim(department)
        order by count(*) desc, btrim(department)
        limit 1
      ) best;

      insert into public.departments (organization_id, name)
      values (g.organization_id, v_name)
      returning id into v_dept;

      select count(*) into v_people
      from public.profiles
      where organization_id = g.organization_id and department_id is null
        and lower(btrim(department)) = g.norm;

      insert into public.department_backfill_report
        (organization_id, issue, legacy_value, detail)
      values (g.organization_id, 'department_created', v_name,
              format('Created from legacy text; %s employee(s) assigned.', v_people));
    end if;

    update public.profiles
    set department_id = v_dept
    where organization_id = g.organization_id
      and department_id is null
      and lower(btrim(department)) = g.norm;

    update public.conversations
    set department_id = v_dept
    where organization_id = g.organization_id
      and type = 'department'
      and department_id is null
      and lower(btrim(department)) = g.norm;
  end loop;
end;
$$;

-- Rows that already had a department_id (Phase 8 edit form) whose legacy text
-- disagrees: department_id wins (it is the newer, structured value). Report only.
insert into public.department_backfill_report (organization_id, issue, legacy_value, profile_id, detail)
select p.organization_id, 'id_text_mismatch', p.department, p.id,
       format('department_id points at "%s" but the legacy text says "%s"; department_id kept.', d.name, p.department)
from public.profiles p
join public.departments d on d.id = p.department_id
where nullif(btrim(p.department), '') is not null
  and lower(btrim(p.department)) <> lower(btrim(d.name));

-- A department channel must point at a department. NOT VALID first so a
-- legacy row the backfill deliberately skipped (ambiguous) cannot abort the
-- migration; new rows are checked immediately either way.
alter table public.conversations
  drop constraint if exists conversations_department_needs_department_id;
alter table public.conversations
  add constraint conversations_department_needs_department_id
  check (type <> 'department' or department_id is not null) not valid;

do $$
begin
  alter table public.conversations validate constraint conversations_department_needs_department_id;
exception when check_violation then
  raise notice 'Some legacy department channels could not be mapped to a department (see department_backfill_report); constraint left NOT VALID.';
end;
$$;

-- ---------------------------------------------------------------------
-- 3. Legacy text is now read-only
-- profiles.department and conversations.department stay for one release so
-- nothing is lost, and are dropped in a later migration once nothing reads
-- them. Nothing in the application writes them any more.
--
-- Transitional safety net for a stale application build: if a write still
-- supplies department TEXT without a department_id, resolve it to an
-- existing active department of the same organization by name (never
-- creating one); the text itself is never stored.
-- ---------------------------------------------------------------------
create or replace function public.resolve_department_by_name(p_org uuid, p_name text)
returns uuid
language sql
stable
as $$
  select case when count(*) = 1 then (array_agg(id))[1] end
  from public.departments
  where organization_id = p_org
    and status = 'active'
    and nullif(btrim(p_name), '') is not null
    and lower(btrim(name)) = lower(btrim(p_name));
$$;

create or replace function public.profiles_freeze_legacy_department()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'INSERT' then
    if new.department_id is null then
      new.department_id := public.resolve_department_by_name(new.organization_id, new.department);
    end if;
    new.department := null;
  else
    if new.department is distinct from old.department
       and new.department_id is not distinct from old.department_id then
      new.department_id := coalesce(
        public.resolve_department_by_name(new.organization_id, new.department),
        new.department_id
      );
    end if;
    new.department := old.department;
  end if;
  return new;
end;
$$;

comment on function public.profiles_freeze_legacy_department() is
  'FR-EMP-01. profiles.department (free text) is read-only legacy since 0019; department_id is the only source of truth. Drop this trigger together with the column.';

drop trigger if exists profiles_freeze_legacy_department on public.profiles;
create trigger profiles_freeze_legacy_department
  before insert or update on public.profiles
  for each row execute function public.profiles_freeze_legacy_department();

-- ---------------------------------------------------------------------
-- 4. Department history (append-only) — FR-EMP-05
-- ---------------------------------------------------------------------
create table public.employee_department_history (
  id                   uuid primary key default gen_random_uuid(),
  organization_id      uuid not null references public.organizations (id),
  employee_id          uuid not null references public.profiles (id),
  from_department_id   uuid references public.departments (id),
  to_department_id     uuid references public.departments (id),
  changed_by           uuid references public.profiles (id),
  effective_date       date not null default ((now() at time zone 'Africa/Nairobi')::date),
  note                 text,
  created_at           timestamptz not null default now(),

  constraint employee_department_history_changed
    check (from_department_id is distinct from to_department_id)
);

comment on table public.employee_department_history is
  'FR-EMP-05. One row per department change, written by the profiles_log_department_change trigger so every code path is covered. Append-only (no update/delete policy). effective_date is when the move takes effect for reporting (defaults to today, Africa/Nairobi); created_at is when it was recorded. Read through employee_department_on() to get the department as it was on a past date.';

create index employee_department_history_employee_idx
  on public.employee_department_history (employee_id, effective_date desc, created_at desc);
create index employee_department_history_org_idx
  on public.employee_department_history (organization_id, created_at desc);

alter table public.employee_department_history enable row level security;

create policy "employee_department_history_select"
  on public.employee_department_history
  for select
  to authenticated
  using (
    public.is_super_admin()
    or (
      organization_id = public.current_org_id()
      and (public.is_org_staff() or employee_id = auth.uid())
    )
  );
-- No insert/update/delete policy: rows are written only by the SECURITY
-- DEFINER trigger below.

create or replace function public.profiles_log_department_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_note      text := nullif(btrim(coalesce(current_setting('app.department_change_note', true), '')), '');
  v_effective date := coalesce(
                        nullif(current_setting('app.department_change_effective', true), '')::date,
                        (now() at time zone 'Africa/Nairobi')::date
                      );
  v_actor     uuid := auth.uid();
  v_from_name text;
  v_to_name   text;
begin
  insert into public.employee_department_history
    (organization_id, employee_id, from_department_id, to_department_id, changed_by, effective_date, note)
  values
    (new.organization_id, new.id, old.department_id, new.department_id, v_actor, v_effective, v_note);

  -- actor_id is NOT NULL on audit_log, so trusted server-side writes with no
  -- signed-in user (service role, migrations) are covered by the history row only.
  if v_actor is not null then
    select name into v_from_name from public.departments where id = old.department_id;
    select name into v_to_name   from public.departments where id = new.department_id;
    insert into public.audit_log (organization_id, actor_id, action, target_table, target_id, reason, metadata)
    values (
      new.organization_id, v_actor, 'department_reallocated', 'profiles', new.id, v_note,
      jsonb_build_object(
        'from_department', v_from_name,
        'to_department', v_to_name,
        'effective_date', v_effective
      )
    );
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_log_department_change on public.profiles;
create trigger profiles_log_department_change
  after update on public.profiles
  for each row
  when (old.department_id is distinct from new.department_id)
  execute function public.profiles_log_department_change();

-- NOTE (trigger design): the department/role triggers above deliberately use
-- plain AFTER UPDATE ... WHEN (old is distinct from new) rather than
-- "UPDATE OF column": the latter only fires when the column is named in the
-- SET list, and a BEFORE trigger (profiles_freeze_legacy_department) can
-- change department_id without it being named.

-- Department as it was on p_date. SECURITY INVOKER: history RLS applies
-- (staff see their org, an employee sees their own).
--   * latest change effective on/before p_date -> its target department
--   * else, changes exist but all are later   -> the department before the first change
--   * else (never moved)                       -> the current department
create or replace function public.employee_department_on(p_employee_id uuid, p_date date)
returns uuid
language plpgsql
stable
set search_path = public
as $$
declare
  v_row record;
begin
  select to_department_id into v_row
  from public.employee_department_history
  where employee_id = p_employee_id and effective_date <= p_date
  order by effective_date desc, created_at desc
  limit 1;
  if found then
    return v_row.to_department_id;
  end if;

  select from_department_id into v_row
  from public.employee_department_history
  where employee_id = p_employee_id
  order by effective_date asc, created_at asc
  limit 1;
  if found then
    return v_row.from_department_id;
  end if;

  return (select department_id from public.profiles where id = p_employee_id);
end;
$$;

comment on function public.employee_department_on(uuid, date) is
  'FR-EMP-05. Department of an employee on a given date, so past payslips/reports do not change when someone is reallocated. Mirrored in TypeScript by departmentOnDate() (src/lib/org-structure/department-history.ts) — keep in step.';

revoke all on function public.employee_department_on(uuid, date) from public, anon;
grant execute on function public.employee_department_on(uuid, date) to authenticated;

-- ---------------------------------------------------------------------
-- 5. Messaging consumers -> department_id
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
          public.is_org_staff()
          or exists (
            select 1 from public.conversation_participants cp
            where cp.conversation_id = c.id and cp.profile_id = auth.uid()
          )
          or c.type = 'broadcast'
          -- department: every member whose CURRENT department_id matches
          -- (live membership — FR-EMP-03).
          or (
            c.type = 'department'
            and c.department_id is not null
            and c.department_id = (
              select p.department_id from public.profiles p where p.id = auth.uid()
            )
          )
        )
    );
$$;

create or replace function public.list_message_contacts()
returns table (id uuid, full_name text, job_title text, department text, role text)
language sql
stable
security definer
set search_path = public
as $$
  select p.id, p.full_name, p.job_title, d.name, p.role
  from public.profiles me
  join public.profiles p
    on p.organization_id = me.organization_id
   and p.status = 'active'
   and p.id <> me.id
  left join public.departments d on d.id = p.department_id
  where me.id = auth.uid()
    and me.status = 'active'
    and (
      (me.role in ('org_admin', 'hr_admin', 'super_admin') and p.role = 'employee')
      or (me.role = 'employee' and p.role in ('org_admin', 'hr_admin'))
    )
  order by p.full_name;
$$;

-- Same body as 0018 except recipients of a department message are matched on
-- department_id. Fan-out cap and "never block the message" behaviour unchanged.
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
-- 6. Privileged-column guards on profiles — FR-EMP-06
-- ---------------------------------------------------------------------
-- 6a. Only an Org Admin (or Super Admin) may change a role. Until now
-- profiles_update let any org staff row-update ANY column of a same-org
-- profile, so an HR Administrator could promote themselves, and an Org Admin
-- could even write role = 'super_admin'. Trusted server-side writes with no
-- signed-in user (service role: createEmployee, bootstrap) are unaffected.
create or replace function public.profiles_guard_role_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller_role text;
  v_caller_org  uuid;
begin
  if new.role is not distinct from old.role or auth.uid() is null then
    return new;
  end if;

  select role, organization_id into v_caller_role, v_caller_org
  from public.profiles where id = auth.uid();

  if v_caller_role = 'super_admin' then
    return new;
  end if;
  if v_caller_role is distinct from 'org_admin' then
    raise exception 'Only an Org Admin can change roles.' using errcode = '42501';
  end if;
  if old.id = auth.uid() then
    raise exception 'You cannot change your own role.' using errcode = '42501';
  end if;
  if old.organization_id <> v_caller_org then
    raise exception 'That employee belongs to another organization.' using errcode = '42501';
  end if;
  if old.role = 'super_admin' or new.role = 'super_admin' then
    raise exception 'Platform roles can only be changed by a Super Admin.' using errcode = '42501';
  end if;
  return new;
end;
$$;

comment on function public.profiles_guard_role_change() is
  'FR-EMP-06. Database-level enforcement of "only org_admin (and super_admin) may change role": hr_admin cannot promote anyone (themselves included), nobody changes their own role, and only a Super Admin touches platform roles.';

drop trigger if exists profiles_guard_role_change on public.profiles;
create trigger profiles_guard_role_change
  before update on public.profiles
  for each row execute function public.profiles_guard_role_change();

create or replace function public.profiles_audit_role_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null then
    insert into public.audit_log (organization_id, actor_id, action, target_table, target_id, metadata)
    values (
      new.organization_id, auth.uid(), 'role_changed', 'profiles', new.id,
      jsonb_build_object('previous_role', old.role, 'new_role', new.role)
    );
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_audit_role_change on public.profiles;
create trigger profiles_audit_role_change
  after update on public.profiles
  for each row
  when (old.role is distinct from new.role)
  execute function public.profiles_audit_role_change();

-- 6b. Self-update guard: extended (see 0002/0011/0012) to also freeze
-- full_name, base_salary and work_location_id. These were never added to the
-- list, so an employee could previously write their own salary through the
-- API. An employee may still edit phone, photo, next-of-kin and the two
-- first-login flags.
create or replace function public.profiles_guard_self_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() = old.id and not (public.is_super_admin() or public.is_org_staff()) then
    new.role := old.role;
    new.organization_id := old.organization_id;
    new.status := old.status;
    new.username := old.username;
    new.email := old.email;
    new.full_name := old.full_name;
    new.department := old.department;
    new.job_title := old.job_title;
    new.department_id := old.department_id;
    new.position_id := old.position_id;
    new.reporting_manager_id := old.reporting_manager_id;
    new.employment_type := old.employment_type;
    new.contract_start_date := old.contract_start_date;
    new.contract_end_date := old.contract_end_date;
    new.contract_expiry_alert_sent_at := old.contract_expiry_alert_sent_at;
    new.base_salary := old.base_salary;
    new.work_location_id := old.work_location_id;
  end if;
  return new;
end;
$$;

comment on function public.profiles_guard_self_update() is
  'Limits self-service profile edits (FR-AUTH-04) to phone/photo/next-of-kin/must_change_password/profile_completed. Extended in 0011 (org structure/contract), 0012 (contract_expiry_alert_sent_at) and 0019 (full_name, base_salary, work_location_id).';

-- ---------------------------------------------------------------------
-- 7. update_employee_record() — FR-EMP-04/05/06/07
-- One atomic write for the complete employee edit screen. SECURITY INVOKER:
-- RLS (org-scoped, staff-only) and the guard triggers above stay in force;
-- this function adds validation with end-user error messages, attaches the
-- reallocation note / effective date for the history trigger, and audits
-- salary and status changes (roles and departments are audited by triggers).
-- Email is deliberately NOT editable here (auth identity — out of scope).
-- ---------------------------------------------------------------------
create or replace function public.update_employee_record(
  p_employee_id          uuid,
  p_full_name            text,
  p_phone                text,
  p_job_title            text,
  p_role                 text,
  p_work_location_id     uuid,
  p_base_salary          numeric,
  p_status               text,
  p_department_id        uuid,
  p_position_id          uuid,
  p_reporting_manager_id uuid,
  p_employment_type      text,
  p_contract_start_date  date,
  p_contract_end_date    date,
  p_change_note          text default null,
  p_effective_date       date default null
)
returns void
language plpgsql
set search_path = public
as $$
declare
  v_me        uuid := auth.uid();
  v_old       public.profiles%rowtype;
  v_position  public.positions%rowtype;
  v_full_name text := btrim(coalesce(p_full_name, ''));
  v_job_title text := nullif(btrim(coalesce(p_job_title, '')), '');
  v_cursor    uuid;
  v_hops      int := 0;
begin
  if v_me is null then
    raise exception 'You need to be signed in.' using errcode = '28000';
  end if;
  if not (public.is_super_admin() or public.is_org_staff()) then
    raise exception 'Only admins can edit employee records.' using errcode = '42501';
  end if;

  select * into v_old from public.profiles where id = p_employee_id; -- RLS-scoped
  if not found then
    raise exception 'Employee not found.' using errcode = 'P0002';
  end if;

  if v_full_name = '' then
    raise exception 'Full name is required.' using errcode = '22023';
  end if;
  if p_role is null or p_role not in ('employee', 'hr_admin', 'org_admin', 'super_admin') then
    raise exception 'Choose a valid role.' using errcode = '22023';
  end if;
  if p_status is null or p_status not in ('active', 'inactive') then
    raise exception 'Choose a valid status.' using errcode = '22023';
  end if;
  if p_employee_id = v_me and p_status = 'inactive' then
    raise exception 'You cannot deactivate your own account.' using errcode = '22023';
  end if;
  if p_base_salary is not null and p_base_salary < 0 then
    raise exception 'Base salary cannot be negative.' using errcode = '22023';
  end if;
  if p_employment_type is null or p_employment_type not in ('permanent', 'contract', 'probation', 'intern') then
    raise exception 'Choose a valid employment type.' using errcode = '22023';
  end if;
  if p_contract_start_date is not null and p_contract_end_date is not null
     and p_contract_end_date < p_contract_start_date then
    raise exception 'Contract end cannot be before contract start.' using errcode = '22023';
  end if;

  if p_work_location_id is not null and p_work_location_id is distinct from v_old.work_location_id then
    if not exists (
      select 1 from public.work_locations
      where id = p_work_location_id and organization_id = v_old.organization_id and status = 'active'
    ) then
      raise exception 'Choose an active work location from this organization.' using errcode = '22023';
    end if;
  end if;

  if p_department_id is not null and p_department_id is distinct from v_old.department_id then
    if not exists (
      select 1 from public.departments
      where id = p_department_id and organization_id = v_old.organization_id and status = 'active'
    ) then
      raise exception 'Choose an active department from this organization.' using errcode = '22023';
    end if;
  end if;

  if p_position_id is not null then
    select * into v_position
    from public.positions
    where id = p_position_id and organization_id = v_old.organization_id;
    if not found then
      raise exception 'That position does not exist.' using errcode = '22023';
    end if;
    if p_department_id is null or v_position.department_id <> p_department_id then
      raise exception 'The chosen position does not belong to the chosen department.' using errcode = '22023';
    end if;
    if p_position_id is distinct from v_old.position_id and v_position.status <> 'active' then
      raise exception 'That position is inactive.' using errcode = '22023';
    end if;
    if v_job_title is null then
      v_job_title := v_position.title;
    end if;
  end if;

  if p_reporting_manager_id is not null then
    if p_reporting_manager_id = p_employee_id then
      raise exception 'An employee cannot be their own manager.' using errcode = '22023';
    end if;
    if p_reporting_manager_id is distinct from v_old.reporting_manager_id then
      if not exists (
        select 1 from public.profiles
        where id = p_reporting_manager_id
          and organization_id = v_old.organization_id
          and status = 'active'
      ) then
        raise exception 'Choose an active manager from this organization.' using errcode = '22023';
      end if;
      -- walk up the chain: the employee must not already be above the new manager
      v_cursor := p_reporting_manager_id;
      while v_cursor is not null and v_hops < 50 loop
        if v_cursor = p_employee_id then
          raise exception 'That would create a reporting loop.' using errcode = '22023';
        end if;
        select reporting_manager_id into v_cursor from public.profiles where id = v_cursor;
        v_hops := v_hops + 1;
      end loop;
    end if;
  end if;

  -- metadata for the department-history trigger (transaction-local)
  perform set_config('app.department_change_note', coalesce(btrim(p_change_note), ''), true);
  perform set_config('app.department_change_effective', coalesce(p_effective_date::text, ''), true);

  update public.profiles
  set full_name            = v_full_name,
      phone                = nullif(btrim(coalesce(p_phone, '')), ''),
      job_title            = v_job_title,
      role                 = p_role,
      work_location_id     = p_work_location_id,
      base_salary          = p_base_salary,
      status               = p_status,
      department_id        = p_department_id,
      position_id          = p_position_id,
      reporting_manager_id = p_reporting_manager_id,
      employment_type      = p_employment_type,
      contract_start_date  = p_contract_start_date,
      contract_end_date    = p_contract_end_date
  where id = p_employee_id;

  perform set_config('app.department_change_note', '', true);
  perform set_config('app.department_change_effective', '', true);

  if p_base_salary is distinct from v_old.base_salary then
    insert into public.audit_log (organization_id, actor_id, action, target_table, target_id, metadata)
    values (v_old.organization_id, v_me, 'salary_changed', 'profiles', p_employee_id,
            jsonb_build_object('previous_base_salary', v_old.base_salary, 'new_base_salary', p_base_salary));
  end if;
  if p_status is distinct from v_old.status then
    insert into public.audit_log (organization_id, actor_id, action, target_table, target_id, metadata)
    values (v_old.organization_id, v_me, 'employee_status_changed', 'profiles', p_employee_id,
            jsonb_build_object('previous_status', v_old.status, 'new_status', p_status));
  end if;
end;
$$;

comment on function public.update_employee_record(uuid, text, text, text, text, uuid, numeric, text, uuid, uuid, uuid, text, date, date, text, date) is
  'FR-EMP-04. Full-state update of one employee by org staff/super admin. Role changes are additionally restricted to Org Admins by profiles_guard_role_change(); department changes are recorded by profiles_log_department_change().';

revoke all on function public.update_employee_record(uuid, text, text, text, text, uuid, numeric, text, uuid, uuid, uuid, text, date, date, text, date) from public, anon;
grant execute on function public.update_employee_record(uuid, text, text, text, text, uuid, numeric, text, uuid, uuid, uuid, text, date, date, text, date) to authenticated;
