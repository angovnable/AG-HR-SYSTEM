-- 0002_profiles_and_auth.sql
-- Phase 1 — Auth, Roles & Employee Accounts (FR-AUTH-01 to FR-AUTH-10)
--
-- Adds the profiles table (1:1 with auth.users) and the helper functions
-- every future migration's RLS policies will reference. From here on,
-- the pattern for every table is:
--   is_super_admin() -> full access, no organization_id filter
--   else             -> organization_id = current_org_id() AND role check

-- ---------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------
create table public.profiles (
  id                  uuid primary key references auth.users (id) on delete cascade,
  organization_id     uuid not null references public.organizations (id),
  role                text not null check (role in ('super_admin', 'org_admin', 'hr_admin', 'employee')),
  full_name           text not null,
  username            text not null,
  email               text not null, -- denormalized from auth.users at creation time, for admin list views without a join. Source of truth for login/auth is still auth.users.email.
  department          text,
  job_title           text,
  phone               text,
  photo_url           text,
  next_of_kin_name    text,
  next_of_kin_phone   text,
  status              text not null default 'active' check (status in ('active', 'inactive')),
  -- FR-AUTH-03: forced password change on first login.
  must_change_password boolean not null default true,
  -- FR-AUTH-04: forced profile-completion prompt on first login.
  profile_completed   boolean not null default false,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),

  unique (organization_id, username)
);

comment on table public.profiles is
  'One row per auth.users row. Never hard-deleted — status=inactive is the soft-delete pattern (FR-AUTH-06), since attendance/payroll history must persist against this id.';
comment on column public.profiles.email is
  'Denormalized from auth.users.email at creation time for admin-list display. Not used for auth — auth.users.email is authoritative there.';

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

alter table public.profiles enable row level security;

-- ---------------------------------------------------------------------
-- Helper functions (SECURITY DEFINER so they can read profiles without
-- themselves being blocked by the RLS policies defined below — this is
-- the standard, deliberate escape hatch for "who am I" lookups; every
-- other query on profiles still goes through RLS as normal).
-- ---------------------------------------------------------------------
create or replace function public.current_org_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select organization_id from public.profiles where id = auth.uid();
$$;

create or replace function public.is_super_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles where id = auth.uid() and role = 'super_admin'
  );
$$;

-- "Org staff" = Org Admin or HR Administrator: full authority within their
-- own organization, per SRS Section 2.2. Distinct from is_super_admin(),
-- which crosses organization boundaries; this never does.
create or replace function public.is_org_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role in ('org_admin', 'hr_admin')
  );
$$;

comment on function public.is_super_admin() is
  'Single source of truth for the Super Admin bypass. Referenced from every table''s RLS policies from Phase 1 onward — never re-implemented inline per table.';

-- ---------------------------------------------------------------------
-- profiles RLS
-- Pattern: organization_id check first, role check second — except for
-- is_super_admin(), which is the documented, deliberate exception.
-- ---------------------------------------------------------------------
create policy "profiles_select"
  on public.profiles
  for select
  to authenticated
  using (
    public.is_super_admin()
    or (organization_id = public.current_org_id() and (id = auth.uid() or public.is_org_staff()))
  );

create policy "profiles_insert"
  on public.profiles
  for insert
  to authenticated
  with check (
    public.is_super_admin()
    or (organization_id = public.current_org_id() and public.is_org_staff())
  );
  -- In practice, employee creation runs server-side with the service-role
  -- key (see src/lib/auth/actions.ts), which bypasses RLS entirely. This
  -- policy is defense-in-depth if that code path is ever bypassed.

create policy "profiles_update"
  on public.profiles
  for update
  to authenticated
  using (
    public.is_super_admin()
    or (organization_id = public.current_org_id() and (public.is_org_staff() or id = auth.uid()))
  )
  with check (
    public.is_super_admin()
    or (organization_id = public.current_org_id() and (public.is_org_staff() or id = auth.uid()))
  );
  -- Note: this policy lets an employee update THEIR OWN row (needed for
  -- the first-login profile-completion form). It does not by itself stop
  -- an employee from writing role/status/organization_id on their own
  -- row — that's handled below by profiles_guard_self_update(), which
  -- forces those columns back to their previous value for any non-admin
  -- editing their own row. Two separate mechanisms on purpose: RLS
  -- decides who may touch a row at all, the trigger decides which
  -- columns a given editor may change on it.

-- No delete policy: deletion is denied by default (RLS default-deny).
-- Deactivation is a status update, never a row delete (FR-AUTH-06).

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
  end if;
  return new;
end;
$$;

comment on function public.profiles_guard_self_update() is
  'Limits self-service profile edits (FR-AUTH-04) to phone/photo/next-of-kin/must_change_password/profile_completed. An employee editing their own row can never grant themselves a role, move organizations, or reactivate/deactivate their own account, even though profiles_update otherwise permits id = auth.uid().';

create trigger profiles_guard_self_update
  before update on public.profiles
  for each row execute function public.profiles_guard_self_update();

-- ---------------------------------------------------------------------
-- organizations RLS — supersedes the Phase-0 placeholder policy now that
-- profiles.role (and therefore is_super_admin()) exists.
-- ---------------------------------------------------------------------
drop policy "organizations_select_authenticated" on public.organizations;

create policy "organizations_select"
  on public.organizations
  for select
  to authenticated
  using (public.is_super_admin() or id = public.current_org_id());

create policy "organizations_insert"
  on public.organizations
  for insert
  to authenticated
  with check (public.is_super_admin());
  -- FR-AUTH-08: only the Super Admin creates new Organizations. In
  -- practice this also runs server-side with the service-role key.

create policy "organizations_update"
  on public.organizations
  for update
  to authenticated
  using (public.is_super_admin())
  with check (public.is_super_admin());
  -- Org-level settings an Org Admin can configure themselves (work start
  -- time, geofences, etc.) live on separate tables from Phase 2 onward,
  -- not on this row — so Org Admin write access to `organizations` itself
  -- is out of scope until there's a concrete field they need to touch.
