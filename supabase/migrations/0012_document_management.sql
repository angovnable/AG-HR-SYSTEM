-- 0012_document_management.sql
-- Phase 9 — Document Management & Contract Expiry Alerts (FR-DOC-01 to FR-DOC-06)
--
-- Depends on Phase 8 (0011_org_structure.sql) for profiles.contract_end_date,
-- and Phase 5 (0006_messaging.sql) for the notifications table/delivery
-- mechanism this phase reuses rather than duplicating.
--
-- Three pieces:
--   1. employee_documents — one row per uploaded file, plus a private
--      Storage bucket holding the actual bytes (same split as messaging's
--      messages table / message-attachments bucket in 0006).
--   2. organization_settings gets one more Admin-configurable knob —
--      document_expiry_alert_days — same "one row per org" pattern as the
--      payroll knobs added in 0004.
--   3. check_expiring_documents() — a scheduled SECURITY DEFINER function,
--      same shape as run_day_close() (0004/0006/0007): loops every
--      organization, writes notifications, and is invoked by pg_cron per
--      supabase/cron-setup.sql (see the note on that file below for why
--      this project's "Edge Function on a cron" language in the
--      Development Guide is implemented as pg_cron in practice — same
--      call run_day_close() already made).

-- ---------------------------------------------------------------------
-- employee_documents
-- ---------------------------------------------------------------------
create table public.employee_documents (
  id                    uuid primary key default gen_random_uuid(),
  organization_id       uuid not null references public.organizations (id),
  profile_id            uuid not null references public.profiles (id),
  document_type         text not null check (document_type in (
                           'id_passport', 'certificate', 'contract',
                           'appointment_letter', 'payslip', 'warning_letter', 'other'
                         )),
  file_path             text not null unique,
  uploaded_by           uuid not null references public.profiles (id),
  uploaded_at           timestamptz not null default now(),
  expiry_date           date,
  -- Set by check_expiring_documents() the first time it alerts on this
  -- row, so a document that sits inside the alert window for weeks
  -- doesn't re-notify on every cron run. See that function's comment.
  expiry_alert_sent_at  timestamptz
);

comment on table public.employee_documents is
  'FR-DOC-01/02/03. file_path is the object path within the employee-documents Storage bucket below, not a public URL — every download goes through a short-lived signed URL (see getEmployeeDocumentUrl in lib/documents/actions.ts), same pattern as message-attachments in 0006. document_type = ''warning_letter'' is the one disciplinary-flavored type that exists before Phase 14''s dedicated disciplinary_case_documents table arrives; it is deliberately hr_admin/org_admin-only even to view (see employee_documents_select below) — the employee it concerns has no read access to their own row, matching the confirmed visibility rule the Extension Guide states for Phase 14.';

-- Path convention enforced by the storage policies below:
--   {organization_id}/{profile_id}/{document_type}/{timestamp}-{filename}
-- All three of the first path segments are exactly the columns this
-- table's own RLS checks, so storage access tracks table access without
-- a join — same reasoning 0006 documents for message-attachments' two
-- segments.

create index employee_documents_profile_idx
  on public.employee_documents (profile_id, document_type);

create index employee_documents_expiry_idx
  on public.employee_documents (organization_id, expiry_date)
  where expiry_date is not null;

alter table public.employee_documents enable row level security;

create policy "employee_documents_select"
  on public.employee_documents
  for select
  to authenticated
  using (
    public.is_super_admin()
    or (organization_id = public.current_org_id() and public.is_org_staff())
    or (
      organization_id = public.current_org_id()
      and profile_id = auth.uid()
      and document_type <> 'warning_letter'
    )
  );

create policy "employee_documents_insert"
  on public.employee_documents
  for insert
  to authenticated
  with check (
    public.is_super_admin()
    or (organization_id = public.current_org_id() and public.is_org_staff())
    or (
      organization_id = public.current_org_id()
      and profile_id = auth.uid()
      and uploaded_by = auth.uid()
      and document_type <> 'warning_letter'
    )
  );
  -- FR-DOC-03: "employee can read/upload their own non-restricted
  -- document types" per the Development Guide — an employee can add to
  -- their own file (e.g. uploading their own ID/passport scan), just not
  -- the hr_admin/org_admin-only warning_letter type, and never on someone
  -- else's profile_id.

create policy "employee_documents_delete"
  on public.employee_documents
  for delete
  to authenticated
  using (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));
  -- Admin-only delete, per the Guide ("hr_admin/org_admin can
  -- read/upload/delete any document"). No update policy — a correction
  -- is a delete + re-upload, same immutable-once-written convention as
  -- messages (0006); the one column that does change after insert,
  -- expiry_alert_sent_at, is written only by the SECURITY DEFINER
  -- function below, which bypasses RLS entirely.

-- ---------------------------------------------------------------------
-- employee-documents storage bucket (FR-DOC-02). Private, signed-URL
-- downloads only — see file_path's comment on the table above for the
-- path convention the policies below parse via storage.foldername().
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('employee-documents', 'employee-documents', false)
on conflict (id) do nothing;

create policy "employee_documents_storage_select"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'employee-documents'
    and (
      public.is_super_admin()
      or (
        (storage.foldername(name))[1] = public.current_org_id()::text
        and (
          public.is_org_staff()
          or (
            (storage.foldername(name))[2] = auth.uid()::text
            and (storage.foldername(name))[3] <> 'warning_letter'
          )
        )
      )
    )
  );

create policy "employee_documents_storage_insert"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'employee-documents'
    and (storage.foldername(name))[1] = public.current_org_id()::text
    and (
      public.is_org_staff()
      or (
        (storage.foldername(name))[2] = auth.uid()::text
        and (storage.foldername(name))[3] <> 'warning_letter'
      )
    )
  );

create policy "employee_documents_storage_delete"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'employee-documents'
    and (storage.foldername(name))[1] = public.current_org_id()::text
    and public.is_org_staff()
  );

-- No update storage policy — same "delete + re-upload" reasoning as the
-- table policies above.

-- ---------------------------------------------------------------------
-- organization_settings — one more Admin-configurable knob, same table
-- Phase 3 (0004) put the payroll knobs on.
-- ---------------------------------------------------------------------
alter table public.organization_settings
  add column document_expiry_alert_days integer not null default 30
    constraint organization_settings_document_expiry_alert_days_check check (document_expiry_alert_days > 0);

comment on column public.organization_settings.document_expiry_alert_days is
  'FR-DOC-04. Admin-configurable window (default 30, per the Development Guide) both the "expiring soon" admin view and check_expiring_documents() use to decide what counts as "expiring soon."';

-- ---------------------------------------------------------------------
-- profiles — contract-expiry alert tracking, same idempotency guard as
-- employee_documents.expiry_alert_sent_at above, added by this phase for
-- the same reason.
-- ---------------------------------------------------------------------
alter table public.profiles
  add column contract_expiry_alert_sent_at timestamptz;

comment on column public.profiles.contract_expiry_alert_sent_at is
  'FR-DOC-05. Set by check_expiring_documents() the first time a contract_end_date (Phase 8) enters the alert window, so the same contract does not re-notify on every cron run while it sits inside the window. Cleared implicitly by never being reset — if contract_end_date itself is later moved out and back into the window, re-notifying requires clearing this column by hand; that edge case is not expected to come up in practice (a contract renewal normally sets a new date, not the same one).';

-- Redefine profiles_guard_self_update() (see 0011) to also freeze this
-- new column against self-edits. It is never sent by client code, but
-- the defensive convention every prior phase adding a profiles column
-- has followed is to add it here explicitly rather than rely on that.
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
    new.department := old.department;
    new.job_title := old.job_title;
    new.department_id := old.department_id;
    new.position_id := old.position_id;
    new.reporting_manager_id := old.reporting_manager_id;
    new.employment_type := old.employment_type;
    new.contract_start_date := old.contract_start_date;
    new.contract_end_date := old.contract_end_date;
    new.contract_expiry_alert_sent_at := old.contract_expiry_alert_sent_at;
  end if;
  return new;
end;
$$;

comment on function public.profiles_guard_self_update() is
  'Limits self-service profile edits (FR-AUTH-04) to phone/photo/next-of-kin/must_change_password/profile_completed. Extended in 0011 for the org-structure/contract columns, and in 0012 to also freeze contract_expiry_alert_sent_at, which only check_expiring_documents() (SECURITY DEFINER, bypasses RLS) should ever write.';

-- ---------------------------------------------------------------------
-- notifications.type — widen the FR-NOT check constraint (see
-- 0006_messaging.sql) to add this phase's two alert types. Same
-- drop-and-recreate approach 0005_leave.sql used to widen
-- attendance_days.status.
-- ---------------------------------------------------------------------
alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type in (
    'deduction_applied', 'leave_reviewed', 'leave_pending', 'day_close_summary',
    'document_expiring', 'contract_expiring'
  ));

-- ---------------------------------------------------------------------
-- check_expiring_documents() — FR-DOC-04/05/06. SECURITY DEFINER, same
-- shape and same "invoked by pg_cron, safe to re-run" spirit as
-- run_day_close() (0004/0006/0007), but idempotent per-row rather than
-- per-day: a document/contract sits inside a 30-day window for ~30
-- consecutive daily runs, so without the expiry_alert_sent_at /
-- contract_expiry_alert_sent_at guards this would re-notify every run
-- for a month instead of once. run_day_close()'s FR-NOT-04 summary
-- accepts daily duplicates as a non-issue for the same reason it is
-- naturally once-per-day already (a day only closes once); that
-- reasoning does not transfer to a multi-week alert window, hence the
-- extra guard columns here.
-- ---------------------------------------------------------------------
create or replace function public.check_expiring_documents()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org               record;
  v_doc                record;
  v_contract           record;
  v_admin              record;
  v_documents_alerted  integer := 0;
  v_contracts_alerted  integer := 0;
begin
  for v_org in
    select o.id as organization_id, coalesce(os.document_expiry_alert_days, 30) as window_days
    from public.organizations o
    left join public.organization_settings os on os.organization_id = o.id
    where o.status = 'active'
  loop
    -- Document expiries (employee_documents.expiry_date).
    for v_doc in
      select ed.id, ed.profile_id, ed.document_type, ed.expiry_date, p.full_name
      from public.employee_documents ed
      join public.profiles p on p.id = ed.profile_id
      where ed.organization_id = v_org.organization_id
        and ed.expiry_date is not null
        and ed.expiry_date >= current_date
        and ed.expiry_date <= (current_date + v_org.window_days)
        and ed.expiry_alert_sent_at is null
    loop
      insert into public.notifications (organization_id, profile_id, type, title, body, link)
      values (
        v_org.organization_id,
        v_doc.profile_id,
        'document_expiring',
        'Document expiring soon',
        format('Your %s expires on %s.', replace(v_doc.document_type, '_', ' '), to_char(v_doc.expiry_date, 'DD Mon YYYY')),
        '/me/documents'
      );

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
          'document_expiring',
          'Employee document expiring soon',
          format('%s''s %s expires on %s.', v_doc.full_name, replace(v_doc.document_type, '_', ' '), to_char(v_doc.expiry_date, 'DD Mon YYYY')),
          '/admin/documents'
        );
      end loop;

      update public.employee_documents set expiry_alert_sent_at = now() where id = v_doc.id;
      v_documents_alerted := v_documents_alerted + 1;
    end loop;

    -- Contract expiries (profiles.contract_end_date, Phase 8). A
    -- permanent employee has no end date to alert on, hence the
    -- employment_type exclusion.
    for v_contract in
      select id, full_name, contract_end_date
      from public.profiles
      where organization_id = v_org.organization_id
        and status = 'active'
        and employment_type <> 'permanent'
        and contract_end_date is not null
        and contract_end_date >= current_date
        and contract_end_date <= (current_date + v_org.window_days)
        and contract_expiry_alert_sent_at is null
    loop
      insert into public.notifications (organization_id, profile_id, type, title, body, link)
      values (
        v_org.organization_id,
        v_contract.id,
        'contract_expiring',
        'Contract expiring soon',
        format('Your contract expires on %s.', to_char(v_contract.contract_end_date, 'DD Mon YYYY')),
        '/me/profile'
      );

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
          'contract_expiring',
          'Employee contract expiring soon',
          format('%s''s contract expires on %s.', v_contract.full_name, to_char(v_contract.contract_end_date, 'DD Mon YYYY')),
          format('/admin/employees/%s', v_contract.id)
        );
      end loop;

      update public.profiles set contract_expiry_alert_sent_at = now() where id = v_contract.id;
      v_contracts_alerted := v_contracts_alerted + 1;
    end loop;
  end loop;

  return jsonb_build_object(
    'documents_alerted', v_documents_alerted,
    'contracts_alerted', v_contracts_alerted
  );
end;
$$;

comment on function public.check_expiring_documents() is
  'The FR-DOC-06 "scheduled check" job. Scans every active organization for employee_documents and profiles.contract_end_date rows entering that organization''s document_expiry_alert_days window, notifies the affected employee and every org_admin/hr_admin in the same organization once each (see the function body for the idempotency guard), same delivery mechanism as every other notification in the system. Invoked by pg_cron (see supabase/cron-setup.sql) or manually via checkExpiringDocumentsNow() for backfill/testing, same split as run_day_close().';

revoke all on function public.check_expiring_documents() from public;
revoke all on function public.check_expiring_documents() from authenticated;
grant execute on function public.check_expiring_documents() to service_role;
