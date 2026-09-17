-- 0014_recruitment_onboarding.sql
-- Phase 12 — Recruitment & Onboarding (FR-REC-01 to FR-REC-10)
--
-- Depends on Phase 1 (0002 — profiles/createEmployee) and Phase 8
-- (0011 — departments/positions, org-structure fields on profiles).
--
-- Two sub-phases, same as the Extension Guide:
--   12a. job_postings / applications / interviews — HR manually enters
--        and pipelines candidates. Confirmed: no public-facing
--        application form, so every write is authenticated
--        hr_admin/org_admin (is_org_staff()) — same "no unauthenticated
--        intake" simplification the Guide calls out.
--   12b. onboarding_checklists (template) / onboarding_tasks (per-hire
--        instances) — auto-assigned when an application moves to
--        'hired'. The actual account creation on hire reuses Phase 1's
--        createEmployee() and Phase 8's updateEmployeeOrgInfo() from
--        application code (lib/recruitment/actions.ts) rather than a
--        SQL-side function, for the same reason openReviewCycle()
--        (Phase 11) does its work through the regular server client
--        instead of a SECURITY DEFINER function: this is a single-org,
--        single-admin-triggered action, not a cross-org scheduled job,
--        so RLS already grants org_staff everything it needs and there
--        is nothing here that needs to bypass it.
--
-- All five new tables carry organization_id directly (not just reachable
-- via a join) — same convention every prior phase has used, so every
-- RLS policy here is a flat is_org_staff()-in-my-org check with no joins
-- to evaluate.

-- ---------------------------------------------------------------------
-- job_postings
-- ---------------------------------------------------------------------
create table public.job_postings (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id),
  title            text not null,
  department_id    uuid references public.departments (id),
  -- Not in the Extension Guide's literal column list for this table, but
  -- positions (Phase 8) are strictly more specific than department, and
  -- the hire flow (hireCandidate, lib/recruitment/actions.ts) needs a
  -- position to hand to updateEmployeeOrgInfo() — same kind of
  -- in-migration extension Phase 8 itself made for contract fields
  -- beyond the original SRS wording. Nullable: a posting can stay at
  -- department-level if the org doesn't track positions that finely.
  position_id      uuid references public.positions (id),
  description      text,
  status           text not null default 'open' check (status in ('open', 'closed')),
  created_by       uuid not null references public.profiles (id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

comment on table public.job_postings is
  'FR-REC-01. Internal record only — there is no public listing or unauthenticated application intake for this posting (confirmed scope, see Extension Guide Phase 12a).';

create trigger job_postings_set_updated_at
  before update on public.job_postings
  for each row execute function public.set_updated_at();

alter table public.job_postings enable row level security;

create policy "job_postings_select"
  on public.job_postings
  for select
  to authenticated
  using (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));

create policy "job_postings_insert"
  on public.job_postings
  for insert
  to authenticated
  with check (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));

create policy "job_postings_update"
  on public.job_postings
  for update
  to authenticated
  using (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()))
  with check (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));

-- No delete policy — close the posting (status = 'closed') instead of
-- deleting one with applications hanging off it, same soft-delete
-- convention as departments/positions (0011).

-- ---------------------------------------------------------------------
-- applications
-- ---------------------------------------------------------------------
create table public.applications (
  id                 uuid primary key default gen_random_uuid(),
  organization_id    uuid not null references public.organizations (id),
  job_posting_id     uuid not null references public.job_postings (id),
  candidate_name     text not null,
  email              text not null,
  phone              text,
  resume_file_path   text,
  status             text not null default 'applied' check (status in (
                       'applied', 'shortlisted', 'interviewing', 'offered', 'rejected', 'hired'
                     )),
  -- Set once, by hireCandidate() (lib/recruitment/actions.ts), the
  -- moment status transitions to 'hired'. Nullable everywhere else.
  hired_profile_id   uuid references public.profiles (id),
  created_by         uuid not null references public.profiles (id),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

comment on table public.applications is
  'FR-REC-02/03. A candidate is not a profiles row until hired — resume_file_path points into the recruitment-documents Storage bucket below (path convention: {organization_id}/{application_id}/{filename}), keyed on this table''s own id rather than a profile_id, since none exists until hire.';

create index applications_job_posting_idx on public.applications (job_posting_id);

create trigger applications_set_updated_at
  before update on public.applications
  for each row execute function public.set_updated_at();

alter table public.applications enable row level security;

create policy "applications_select"
  on public.applications
  for select
  to authenticated
  using (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));

create policy "applications_insert"
  on public.applications
  for insert
  to authenticated
  with check (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));

create policy "applications_update"
  on public.applications
  for update
  to authenticated
  using (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()))
  with check (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));

-- No delete policy — reject the application (status = 'rejected') rather
-- than deleting a record that may have interviews attached.

-- ---------------------------------------------------------------------
-- interviews
-- ---------------------------------------------------------------------
create table public.interviews (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id),
  application_id   uuid not null references public.applications (id),
  scheduled_at     timestamptz not null,
  interviewer_id   uuid references public.profiles (id),
  -- Same 1-5 rating scale as kpi_definitions' 'rating' target_type
  -- (Phase 11) — reusing a scale the client already sees elsewhere
  -- rather than inventing a second one.
  score            smallint check (score between 1 and 5),
  notes            text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

comment on table public.interviews is
  'FR-REC-04/05. interviewer_id is informational (who conducted it) — the Extension Guide keeps recruitment entirely an Admin/HR UI, so there is no interviewer-restricted view here the way is_direct_manager() restricts Phase 11; any hr_admin/org_admin can schedule, score, or reschedule any interview in their org.';

create index interviews_application_idx on public.interviews (application_id);

create trigger interviews_set_updated_at
  before update on public.interviews
  for each row execute function public.set_updated_at();

alter table public.interviews enable row level security;

create policy "interviews_select"
  on public.interviews
  for select
  to authenticated
  using (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));

create policy "interviews_insert"
  on public.interviews
  for insert
  to authenticated
  with check (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));

create policy "interviews_update"
  on public.interviews
  for update
  to authenticated
  using (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()))
  with check (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));

create policy "interviews_delete"
  on public.interviews
  for delete
  to authenticated
  using (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));
  -- Unlike postings/applications, a mis-scheduled interview has no
  -- downstream record depending on it, so a real delete (not a status
  -- flag) is the right correction here — same reasoning as attendance
  -- override's delete-and-reclassify pattern.

-- ---------------------------------------------------------------------
-- recruitment-documents storage bucket (resumes). Private, admin-only —
-- unlike employee-documents (0012) there is no employee/self-service
-- side to this bucket, since a candidate is not an authenticated user.
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('recruitment-documents', 'recruitment-documents', false)
on conflict (id) do nothing;

create policy "recruitment_documents_storage_select"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'recruitment-documents'
    and (public.is_super_admin() or ((storage.foldername(name))[1] = public.current_org_id()::text and public.is_org_staff()))
  );

create policy "recruitment_documents_storage_insert"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'recruitment-documents'
    and (storage.foldername(name))[1] = public.current_org_id()::text
    and public.is_org_staff()
  );

create policy "recruitment_documents_storage_delete"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'recruitment-documents'
    and (storage.foldername(name))[1] = public.current_org_id()::text
    and public.is_org_staff()
  );

-- ---------------------------------------------------------------------
-- onboarding_checklists — the reusable task-name template, one row per
-- task (same normalization choice as kpi_definitions being one row per
-- KPI rather than an array column: it's what every list/toggle UI in
-- this codebase already expects, and it lets a single task be
-- deactivated without rewriting a template blob).
-- ---------------------------------------------------------------------
create table public.onboarding_checklists (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id),
  task_name        text not null,
  sort_order       integer not null default 0,
  status           text not null default 'active' check (status in ('active', 'inactive')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  unique (organization_id, task_name)
);

comment on table public.onboarding_checklists is
  'FR-REC-08. The org''s standing onboarding template — hireCandidate() (lib/recruitment/actions.ts) snapshots every ''active'' row here into onboarding_tasks for a newly hired employee. Editing or deactivating a template row never touches onboarding_tasks already assigned from an earlier snapshot (see that table''s comment).';

create trigger onboarding_checklists_set_updated_at
  before update on public.onboarding_checklists
  for each row execute function public.set_updated_at();

alter table public.onboarding_checklists enable row level security;

create policy "onboarding_checklists_select"
  on public.onboarding_checklists
  for select
  to authenticated
  using (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));

create policy "onboarding_checklists_insert"
  on public.onboarding_checklists
  for insert
  to authenticated
  with check (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));

create policy "onboarding_checklists_update"
  on public.onboarding_checklists
  for update
  to authenticated
  using (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()))
  with check (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));

-- No delete policy — deactivate (status = 'inactive') instead, same
-- convention as departments/positions/kpi_definitions.

-- ---------------------------------------------------------------------
-- onboarding_tasks — per-hire instances, snapshotted from
-- onboarding_checklists at hire time. task_name is copied text, not a
-- live join, and checklist_item_id is kept only as an optional
-- provenance pointer (nullified if the template row is later removed —
-- there is no delete policy on the template table above, but keeping
-- on delete set null here costs nothing and matches the "history
-- survives template edits" comment above).
-- ---------------------------------------------------------------------
create table public.onboarding_tasks (
  id                  uuid primary key default gen_random_uuid(),
  organization_id     uuid not null references public.organizations (id),
  profile_id          uuid not null references public.profiles (id),
  checklist_item_id   uuid references public.onboarding_checklists (id) on delete set null,
  task_name           text not null,
  completed_at        timestamptz,
  completed_by        uuid references public.profiles (id),
  created_at          timestamptz not null default now()
);

comment on table public.onboarding_tasks is
  'FR-REC-09/10. Admin/HR-only per the Extension Guide (no employee self-service view in this phase — track-only from the Admin/Onboarding page). completed_by records which admin/HR user ticked it off.';

create index onboarding_tasks_profile_idx on public.onboarding_tasks (profile_id);

alter table public.onboarding_tasks enable row level security;

create policy "onboarding_tasks_select"
  on public.onboarding_tasks
  for select
  to authenticated
  using (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));

create policy "onboarding_tasks_insert"
  on public.onboarding_tasks
  for insert
  to authenticated
  with check (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));

create policy "onboarding_tasks_update"
  on public.onboarding_tasks
  for update
  to authenticated
  using (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()))
  with check (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));

-- No delete policy — a task belongs to a hire's fixed record; removing
-- one from an in-progress checklist isn't a supported flow in v1.
