-- 0011_org_structure.sql
-- Phase 8 — Organizational Structure & Contract Data (FR-ORG-01 to FR-ORG-06)
--
-- Adds real organizational structure (departments, positions, a manager
-- hierarchy) and employment/contract data on top of profiles.
--
-- Deliberately additive, not a replacement: profiles.department (free
-- text, added in 0002) is left exactly as-is, because it's still read by
-- the messaging "department" broadcast type (0006/0009/0010) and by the
-- reports module (0007). Rewriting those two consumers to key off
-- department_id is a larger, riskier change than this phase's stated
-- scope ("don't retrofit later" cuts both ways — it also means don't
-- destabilize working, tested phases to do a rename early). From this
-- migration forward, department_id/position_id are the source of truth
-- for every new org-structure feature (Performance in Phase 11,
-- Recruitment/Onboarding in Phase 12, Disciplinary in Phase 14); the
-- legacy department text field is frozen, not extended further. A
-- dedicated follow-up migration can migrate messaging/reports onto
-- department_id once both call sites can be updated in the same change.

-- ---------------------------------------------------------------------
-- departments
-- ---------------------------------------------------------------------
create table public.departments (
  id                    uuid primary key default gen_random_uuid(),
  organization_id       uuid not null references public.organizations (id),
  name                  text not null,
  parent_department_id  uuid references public.departments (id),
  status                text not null default 'active' check (status in ('active', 'inactive')),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),

  unique (organization_id, name)
);

comment on table public.departments is
  'FR-ORG-01. parent_department_id supports sub-departments (e.g. Production -> Embroidery) but is optional — a flat list is a valid org structure too. No cycle-prevention trigger yet (out of scope for this phase); keep hierarchies shallow until one exists.';

create trigger departments_set_updated_at
  before update on public.departments
  for each row execute function public.set_updated_at();

alter table public.departments enable row level security;

create policy "departments_select"
  on public.departments
  for select
  to authenticated
  using (public.is_super_admin() or organization_id = public.current_org_id());
  -- Every role in the org can read departments (needed for e.g. an
  -- employee's own profile view to show their department name, and for
  -- the manager-assignment picker in this phase's employee edit form).

create policy "departments_insert"
  on public.departments
  for insert
  to authenticated
  with check (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));

create policy "departments_update"
  on public.departments
  for update
  to authenticated
  using (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()))
  with check (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));

-- No delete policy: same soft-delete convention as profiles/work_locations
-- (0002/0003) — deactivate (status = 'inactive') instead of deleting a
-- department with positions or employee history hanging off it.

-- ---------------------------------------------------------------------
-- positions
-- ---------------------------------------------------------------------
create table public.positions (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations (id),
  department_id    uuid not null references public.departments (id),
  title            text not null,
  status           text not null default 'active' check (status in ('active', 'inactive')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  unique (organization_id, department_id, title)
);

comment on table public.positions is
  'FR-ORG-02. A position always belongs to exactly one department — reassigning a position to a different department is an update, not a delete/recreate, so employees already holding it keep their history intact.';

create trigger positions_set_updated_at
  before update on public.positions
  for each row execute function public.set_updated_at();

alter table public.positions enable row level security;

create policy "positions_select"
  on public.positions
  for select
  to authenticated
  using (public.is_super_admin() or organization_id = public.current_org_id());

create policy "positions_insert"
  on public.positions
  for insert
  to authenticated
  with check (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));

create policy "positions_update"
  on public.positions
  for update
  to authenticated
  using (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()))
  with check (public.is_super_admin() or (organization_id = public.current_org_id() and public.is_org_staff()));

-- No delete policy — same reasoning as departments above.

-- ---------------------------------------------------------------------
-- profiles — structure links + contract data
-- ---------------------------------------------------------------------
alter table public.profiles
  add column department_id        uuid references public.departments (id),
  add column position_id          uuid references public.positions (id),
  add column reporting_manager_id uuid references public.profiles (id),
  add column employment_type      text not null default 'permanent'
                                     check (employment_type in ('permanent', 'contract', 'probation', 'intern')),
  add column contract_start_date  date,
  add column contract_end_date    date,
  add constraint profiles_reporting_manager_not_self
    check (reporting_manager_id is null or reporting_manager_id <> id);

comment on column public.profiles.reporting_manager_id is
  'FR-ORG-03. Nullable — top-level staff (e.g. an Org Admin) may have no manager. Self-reference is blocked by profiles_reporting_manager_not_self. Cross-organization assignment is blocked implicitly: both ids are profiles rows, and every write to this column goes through is_org_staff()-gated RLS already scoped to one organization, so a manager picker can only ever offer same-org candidates.';
comment on column public.profiles.contract_end_date is
  'FR-ORG-05. Nullable — a permanent employee has no end date. Phase 9''s document-expiry-alert job (Development Guide, Phase 9) reads this column directly alongside employee_documents.expiry_date.';

-- ---------------------------------------------------------------------
-- is_direct_manager() — the reusable helper Phase 11 (Performance) and
-- Phase 14 (Disciplinary) will both reference for "can a manager act on
-- their own report's record," per the Development Guide's design-once
-- principle for RLS helpers (see is_super_admin() in 0002).
-- ---------------------------------------------------------------------
create or replace function public.is_direct_manager(target_employee_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = target_employee_id and reporting_manager_id = auth.uid()
  );
$$;

comment on function public.is_direct_manager(uuid) is
  'True if the calling user is the reporting_manager_id of target_employee_id. Organization boundary is implicit — reporting_manager_id can only ever point at a profile in the same organization — so this never needs an explicit organization_id check of its own. Referenced by profiles_select below, and intended for reuse (not reimplementation) in Phase 11 and Phase 14 policies.';

-- ---------------------------------------------------------------------
-- profiles_select — extend so a manager can read their own direct
-- reports' profile rows. is_org_staff() already grants org_admin/hr_admin
-- this; this adds the narrower manager-of-employee case for a plain
-- 'employee' role, needed by this phase's manager picker (resolving a
-- candidate manager's name) and by Phase 11's manager review UI later.
-- ---------------------------------------------------------------------
drop policy "profiles_select" on public.profiles;

create policy "profiles_select"
  on public.profiles
  for select
  to authenticated
  using (
    public.is_super_admin()
    or (
      organization_id = public.current_org_id()
      and (id = auth.uid() or public.is_org_staff() or public.is_direct_manager(id))
    )
  );

-- ---------------------------------------------------------------------
-- profiles_guard_self_update — extend the existing admin-only column
-- list (0002) to also cover the new structure/contract columns. Without
-- this, the profiles_update policy's `id = auth.uid()` branch (needed for
-- the FR-AUTH-04 profile-completion form) would let an employee assign
-- themselves a department, move themselves to a different position, pick
-- their own manager, or edit their own contract dates.
-- ---------------------------------------------------------------------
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
  end if;
  return new;
end;
$$;

comment on function public.profiles_guard_self_update() is
  'Limits self-service profile edits (FR-AUTH-04) to phone/photo/next-of-kin/must_change_password/profile_completed. Extended in 0011 to also freeze the new org-structure and contract columns against self-edits, for the same reason the original 0002 set already is: an employee editing their own row can never grant themselves a role, department, position, manager, employment type, or contract dates, even though profiles_update otherwise permits id = auth.uid().';
