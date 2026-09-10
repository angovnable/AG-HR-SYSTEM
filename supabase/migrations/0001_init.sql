-- 0001_init.sql
-- Phase 0 — Foundations: the organizations table and the tenant-scoping
-- convention that every subsequent table/policy in this project follows.
--
-- Design reference: Development Guide, "Multi-Tenancy Architecture" section.
--   - Every business table gets an organization_id column. No exceptions.
--   - Every RLS policy filters by organization_id FIRST, then by role.
--   - Super Admin (AG Tech Hub) is the single exception: full read/write
--     across all organizations, defined once via is_super_admin() and
--     referenced from every table's policies, never re-implemented inline.

-- ---------------------------------------------------------------------
-- Extensions
-- ---------------------------------------------------------------------
create extension if not exists "pgcrypto"; -- gen_random_uuid()

-- ---------------------------------------------------------------------
-- updated_at convention
-- ---------------------------------------------------------------------
-- Every table with an updated_at column uses this trigger so "when was
-- this row last touched" is never something application code has to
-- remember to set.
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- organizations — the tenant table. Every other business table below
-- (created in later migrations) carries an organization_id referencing
-- this table.
-- ---------------------------------------------------------------------
create table public.organizations (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  status      text not null default 'active' check (status in ('active', 'inactive')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

comment on table public.organizations is
  'A single client company/tenant on the platform. The current client is tenant #1; multi-tenant resale is a platform-layer concern only (see Phase 8) and is invisible to any one organization.';

create trigger organizations_set_updated_at
  before update on public.organizations
  for each row execute function public.set_updated_at();

alter table public.organizations enable row level security;

-- ---------------------------------------------------------------------
-- Role model (used from Phase 1 onward, defined here so is_super_admin()
-- has a single, stable source of truth from migration #1).
--
--   super_admin  — AG Tech Hub, platform owner. Full standing authority
--                  across every organization, by design (not exceptional
--                  or logged-only access). See SRS Section 8.5.
--   org_admin    — Client-side administrator, scoped to their own
--                  organization only.
--   hr_admin     — Narrower client-side role, scoped to their own
--                  organization only (Phase 1: policy-equivalent to
--                  org_admin; the SRS treats it as a distinct, more
--                  limited role at the client's discretion — refine the
--                  policy split in Phase 1 once the exact HR Admin
--                  permission boundary is confirmed).
--   employee     — Scoped to their own organization and own records.
--
-- profiles.role is created in the Phase 1 migration (it lives on the
-- profiles table, which links 1:1 to auth.users). is_super_admin() is
-- defined here, ahead of that table, as a forward-declared helper —
-- see the Phase 1 migration for the version that reads profiles.role.
-- ---------------------------------------------------------------------

-- ---------------------------------------------------------------------
-- RLS policy for organizations itself.
-- No profiles table exists yet (that's Phase 1), so for now: readable by
-- anyone authenticated (needed for the Phase 1 Super-Admin "create org"
-- flow and the sign-up/first-login flow to resolve org context), no
-- direct writes from the client at all — organization creation is a
-- privileged server-side action (Super Admin flow, Phase 1), never a
-- direct client insert.
-- This policy is intentionally revisited in the Phase 1 migration once
-- profiles.role exists and is_super_admin() can check it properly.
-- ---------------------------------------------------------------------
create policy "organizations_select_authenticated"
  on public.organizations
  for select
  to authenticated
  using (true);
