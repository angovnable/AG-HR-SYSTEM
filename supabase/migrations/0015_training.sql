-- 0015_training.sql
-- Phase 13 — Training & Development (FR-TRN-01 to FR-TRN-06)
--
-- Depends on Phase 9 (0012_document_management.sql): certificates reuse
-- the employee-documents Storage bucket and its RLS pattern (Extension
-- Guide, Phase 13) rather than a separate file-storage path — the only
-- schema change that reuse requires is widening
-- employee_documents.document_type to accept 'training_certificate',
-- done at the bottom of this file. No new Storage bucket, no new storage
-- policies: the existing employee-documents ones already grant
-- is_org_staff() write access to any profile's folder for any
-- document_type other than 'warning_letter', which is all this phase's
-- upload flow needs (per the Extension Guide, certificate upload is
-- Admin/HR-only — there is no employee self-service upload path for
-- this phase, unlike most other document types in Phase 9).
--
-- Two tables, same "parent event + child attendance rows" shape as
-- job_postings/applications (0014) rather than one wide table:
--   trainings           — one row per training session/event.
--   training_attendance — one row per (training, attendee), carrying
--                         the attended flag and an optional certificate
--                         path. profile_id rows are added by HR up
--                         front (the attendee list), then flipped to
--                         attended = true — either directly, or
--                         implicitly the moment a certificate is
--                         recorded (see recordTrainingCertificate,
--                         lib/training/actions.ts) — once the session
--                         has happened.

-- ---------------------------------------------------------------------
-- trainings
-- ---------------------------------------------------------------------
create table public.trainings (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id),
  title            text not null,
  description      text,
  scheduled_date   date not null,
  cost             numeric(12, 2),
  -- Not in the Extension Guide's literal column list for this table, but
  -- every other event/template table in this schema (job_postings,
  -- onboarding_checklists, kpi_definitions) carries a status column for
  -- the same "close it out without deleting a row attendance/history
  -- hangs off" reason — same kind of in-migration extension Phase 8/12
  -- themselves made beyond their own original wording.
  status           text not null default 'scheduled'
                     check (status in ('scheduled', 'completed', 'cancelled')),
  created_by       uuid not null references public.profiles (id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

comment on table public.trainings is
  'FR-TRN-01. One row per training session/event. status is descriptive only (drives the badge shown on /admin/training and hides cancelled sessions from the employee-facing history) — nothing in this schema enforces that attendance can only be marked once a session is ''completed''; HR can mark attendance and attach certificates at any point, same "trust the admin, don''t over-constrain the workflow" stance the rest of this schema takes (e.g. performance_reviews'' status not gating when scores can be entered).';

create index trainings_org_date_idx on public.trainings (organization_id, scheduled_date);

create trigger trainings_set_updated_at
  before update on public.trainings
  for each row execute function public.set_updated_at();

alter table public.trainings enable row level security;

create policy "trainings_select"
  on public.trainings
  for select
  to authenticated
  using (public.is_super_admin() or organization_id = public.current_org_id());
  -- Every role in the org can read the training list — same as
  -- departments/kpi_definitions (0011/0013): a training's title/date is
  -- not sensitive, and an employee's own /me/training page needs to
  -- resolve the title/date/description for the training_attendance rows
  -- it joins against.

create policy "trainings_insert"
  on public.trainings
  for insert
  to authenticated
  with check (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));

create policy "trainings_update"
  on public.trainings
  for update
  to authenticated
  using (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()))
  with check (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));

-- No delete policy — cancel (status = 'cancelled') instead of deleting a
-- session with attendance/certificate rows hanging off it, same
-- soft-delete convention as departments/positions/job_postings.

-- ---------------------------------------------------------------------
-- training_attendance — FR-TRN-02/03/04. One row per (training, attendee).
-- ---------------------------------------------------------------------
create table public.training_attendance (
  id                    uuid primary key default gen_random_uuid(),
  organization_id       uuid not null references public.organizations (id),
  training_id           uuid not null references public.trainings (id),
  profile_id            uuid not null references public.profiles (id),
  attended              boolean not null default false,
  -- Points into the employee-documents bucket (see 0012), same
  -- denormalized "text path, not a foreign key" convention
  -- applications.resume_file_path (0014) already uses for a Storage
  -- path column — the file itself is also recorded as its own
  -- employee_documents row (document_type = 'training_certificate') by
  -- recordTrainingCertificate() (lib/training/actions.ts), so the
  -- employee's general /me/documents view and this session-specific
  -- record both resolve the same signed URL without a join between them.
  certificate_file_path text,
  marked_by             uuid references public.profiles (id),
  marked_at             timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),

  unique (training_id, profile_id)
);

comment on table public.training_attendance is
  'FR-TRN-02/03/04. attended defaults to false when HR adds someone to a session''s attendee list; recordTrainingCertificate() (lib/training/actions.ts) sets it to true automatically the moment a certificate is attached, on the assumption that a certificate implies attendance — HR can still flip it independently for a session with no certificate step. marked_by/marked_at record who last touched attendance/the certificate for this row and when, same "who did this" provenance onboarding_tasks.completed_by (0014) already carries.';

create index training_attendance_training_idx on public.training_attendance (training_id);
create index training_attendance_profile_idx on public.training_attendance (profile_id);

create trigger training_attendance_set_updated_at
  before update on public.training_attendance
  for each row execute function public.set_updated_at();

alter table public.training_attendance enable row level security;

create policy "training_attendance_select"
  on public.training_attendance
  for select
  to authenticated
  using (
    public.is_super_admin()
    or (organization_id = public.current_org_id() and public.is_org_staff())
    or (organization_id = public.current_org_id() and profile_id = auth.uid())
  );
  -- FR-TRN-06 — an employee can read their own attendance/certificate
  -- rows (their training history) but not another employee's.

create policy "training_attendance_insert"
  on public.training_attendance
  for insert
  to authenticated
  with check (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));
  -- Admin/HR-only, per the Extension Guide — there is no employee
  -- self-enrollment flow in this phase, same "track-only" scope
  -- onboarding_tasks (0014) took for its per-hire rows.

create policy "training_attendance_update"
  on public.training_attendance
  for update
  to authenticated
  using (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()))
  with check (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));

create policy "training_attendance_delete"
  on public.training_attendance
  for delete
  to authenticated
  using (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));
  -- Unlike trainings itself, removing a mis-added attendee has no
  -- downstream record depending on it once no certificate is attached —
  -- same reasoning interviews' delete policy (0014) gives for a real
  -- delete instead of a status flag. removeTrainingAttendee()
  -- (lib/training/actions.ts) additionally refuses the removal at the
  -- application layer while a certificate is still attached, so that
  -- guard lives with the rest of this phase's business logic rather
  -- than as a second, harder-to-read policy condition here.

-- ---------------------------------------------------------------------
-- employee_documents.document_type — widen the FR-DOC check constraint
-- (0012) to add this phase's certificate type. Same drop-and-recreate
-- approach 0012 itself used to widen notifications.type.
-- ---------------------------------------------------------------------
alter table public.employee_documents drop constraint employee_documents_document_type_check;
alter table public.employee_documents add constraint employee_documents_document_type_check
  check (document_type in (
    'id_passport', 'certificate', 'contract',
    'appointment_letter', 'payslip', 'warning_letter', 'training_certificate', 'other'
  ));
