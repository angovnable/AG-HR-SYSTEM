-- 0016_disciplinary.sql
-- Phase 14 — Disciplinary & Employee Relations (FR-DISC-01 to FR-DISC-07)
--
-- Depends on:
--   Phase 8  (0011_org_structure.sql)  — manager hierarchy context
--   Phase 9  (0012_document_management.sql) — Storage bucket for attachments
--   Phase 0/7 (0003_attendance.sql / audit_log) — audit trail pattern
--
-- CRITICAL ACCESS-CONTROL NOTE (Extension Guide, Phase 14):
--   "This module needs the tightest access control in the whole system."
--   Visibility is hr_admin/org_admin/super_admin ONLY.
--   The employee themselves, their direct manager (is_direct_manager()),
--   and all peers have NO read access — unlike every other module in this
--   system where at least self-access is granted to the subject employee.
--
--   Specifically: is_direct_manager() from Phase 8 is deliberately NOT
--   referenced in any RLS policy in this file. That helper is used in
--   Phase 11 (Performance) and Phase 12 (Recruitment) where manager
--   self-service is intended. It must NOT bleed into this module.
--
-- STORAGE: attachments are stored in the existing employee-documents
--   bucket (Phase 9) under a disciplinary/ path prefix. They are
--   recorded in disciplinary_case_documents (a dedicated table, not
--   employee_documents) so this module's RLS policy can be independently
--   locked down — the same file stored as an employee_documents row would
--   inherit the general document visibility rules, which are too permissive.
--
-- AUDIT: every state-changing action (raise, attach, resolve) writes an
--   audit_log row — exactly the kind of action the audit trail exists for,
--   per the Extension Guide.

-- -------------------------------------------------------------------------
-- disciplinary_cases — FR-DISC-01/02/03
-- -------------------------------------------------------------------------
create table public.disciplinary_cases (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id),
  -- The employee the case is against.
  profile_id       uuid not null references public.profiles (id),
  -- HR/Admin who raised the case.
  raised_by        uuid not null references public.profiles (id),
  case_type        text not null check (case_type in ('warning', 'show_cause', 'hearing')),
  status           text not null default 'open' check (status in ('open', 'resolved')),
  description      text not null,
  -- Populated when status transitions to 'resolved'.
  resolution       text,
  resolved_at      timestamptz,
  resolved_by      uuid references public.profiles (id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

comment on table public.disciplinary_cases is
  'FR-DISC-01. One row per disciplinary case. Visibility is hr_admin/org_admin/super_admin ONLY — the subject employee and their direct manager have no access (see RLS below). case_type represents the formal action: warning = written warning letter; show_cause = formal notice requiring the employee to explain conduct; hearing = disciplinary hearing convened.';

comment on column public.disciplinary_cases.case_type is
  'warning: written warning; show_cause: formal notice to explain conduct; hearing: full disciplinary hearing.';

create index disciplinary_cases_org_idx   on public.disciplinary_cases (organization_id);
create index disciplinary_cases_profile_idx on public.disciplinary_cases (profile_id);

create trigger disciplinary_cases_set_updated_at
  before update on public.disciplinary_cases
  for each row execute function public.set_updated_at();

alter table public.disciplinary_cases enable row level security;

-- HR_ADMIN / ORG_ADMIN / SUPER_ADMIN only — no self-access, no manager access.
-- Deliberately does NOT use is_direct_manager() (see file header).
create policy "disciplinary_cases_select"
  on public.disciplinary_cases
  for select
  to authenticated
  using (
    public.is_super_admin()
    or (organization_id = public.current_org_id() and public.is_org_staff())
  );

create policy "disciplinary_cases_insert"
  on public.disciplinary_cases
  for insert
  to authenticated
  with check (
    public.is_super_admin()
    or (organization_id = public.current_org_id() and public.is_org_staff())
  );

-- Only update (for resolving, editing description) — no delete.
-- Disciplinary records are never removed; they are retained for HR audit.
create policy "disciplinary_cases_update"
  on public.disciplinary_cases
  for update
  to authenticated
  using (
    public.is_super_admin()
    or (organization_id = public.current_org_id() and public.is_org_staff())
  )
  with check (
    public.is_super_admin()
    or (organization_id = public.current_org_id() and public.is_org_staff())
  );

-- No delete policy — disciplinary records must never be removed.
-- HR must resolve rather than delete; deletions blocked at RLS level.

-- -------------------------------------------------------------------------
-- disciplinary_case_documents — FR-DISC-04
-- -------------------------------------------------------------------------
-- A separate table rather than reusing employee_documents, specifically so
-- this module's RLS can be independently locked down (Extension Guide,
-- Phase 14: "a dedicated table rather than reusing employee_documents,
-- specifically so its RLS policy can be independently locked down").
-- file_path points into the employee-documents Storage bucket under a
-- disciplinary/${organization_id}/${case_id}/ prefix — same bucket,
-- different path prefix, same signed-URL pattern (see documents/actions.ts).
create table public.disciplinary_case_documents (
  id           uuid primary key default gen_random_uuid(),
  case_id      uuid not null references public.disciplinary_cases (id),
  -- Denormalized from the case for the storage-path scoping query
  -- in getDisciplinaryCaseDocumentUrl() — avoids a join to cases in RLS.
  organization_id uuid not null references public.organizations (id),
  file_path    text not null,
  uploaded_by  uuid not null references public.profiles (id),
  uploaded_at  timestamptz not null default now()
);

comment on table public.disciplinary_case_documents is
  'FR-DISC-04. One row per file attached to a disciplinary case. Same hr_admin/org_admin/super_admin-only RLS as disciplinary_cases — deliberately does not inherit from employee_documents RLS which is too permissive for this sensitivity level.';

create index disciplinary_case_documents_case_idx on public.disciplinary_case_documents (case_id);

alter table public.disciplinary_case_documents enable row level security;

create policy "disciplinary_case_documents_select"
  on public.disciplinary_case_documents
  for select
  to authenticated
  using (
    public.is_super_admin()
    or (organization_id = public.current_org_id() and public.is_org_staff())
  );

create policy "disciplinary_case_documents_insert"
  on public.disciplinary_case_documents
  for insert
  to authenticated
  with check (
    public.is_super_admin()
    or (organization_id = public.current_org_id() and public.is_org_staff())
  );

-- No update (paths are immutable once stored) or delete (audit retention).
-- HR who uploads the wrong file should raise a new case document row.
-- In practice, a mis-uploaded file can be cleaned up via super_admin
-- console access — this is the same "no delete at application layer" stance
-- the audit_log and disciplinary_cases tables take.

-- -------------------------------------------------------------------------
-- Widen status-badge vocabulary — 'resolved' is new for this module.
-- No DB schema change needed (status_badge.tsx handles it client-side);
-- this comment records that 'resolved' is the new Phase 14 status string.
-- -------------------------------------------------------------------------

-- -------------------------------------------------------------------------
-- audit_log inserts — handled in application layer (lib/disciplinary/actions.ts)
-- rather than triggers, same approach as attendance overrides and payroll
-- manual deductions (0003/0004), which write to audit_log from server
-- actions rather than DB triggers. DB-layer comments below document the
-- expected audit_log.action values for this module:
--   'disciplinary_case_raised'   — new case opened
--   'disciplinary_case_resolved' — case marked resolved with outcome
--   'disciplinary_doc_attached'  — evidence file added to a case
-- -------------------------------------------------------------------------
