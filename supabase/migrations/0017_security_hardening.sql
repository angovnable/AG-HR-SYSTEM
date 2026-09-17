-- 0017_security_hardening.sql
-- Phase 15 — Security Hardening: Two-Factor Authentication (FR-SEC-01 to FR-SEC-03)
--
-- Unlike every earlier phase, this one adds almost no schema:
--   - TOTP enrollment, challenge/verify, and recovery ("backup") codes are
--     all native Supabase Auth features (GoTrue's own auth.mfa_factors /
--     auth.mfa_amr_claims tables), enrolled and verified straight from
--     supabase-js (`supabase.auth.mfa.*`, `supabase.auth.mfa.recoveryCodes.*`
--     — the latter is a newer, still-`@experimental`-tagged API in
--     @supabase/supabase-js 2.116.0, gated behind the client's
--     `auth.experimental.recoveryCodes: true` option; see
--     src/lib/supabase/client.ts and src/lib/supabase/server.ts). No public
--     table, and no custom crypto, holds a factor secret or a code hash
--     anywhere in this codebase — exactly "No custom crypto to write" per
--     the Extension Guide.
--   - Recovery codes additionally need to be enabled for this project on
--     the Supabase side (self-hosted GoTrue version and/or hosted-project
--     support) — this is a project-level toggle outside this repo's
--     migrations, so flag it for the client the same way the work-week
--     default (0004_payroll.sql) and FR-COM-05 visibility rule were
--     flagged: confirm it's actually available before relying on it in
--     production, since supabase/config.toml (below) only covers TOTP.
--   - Enforcement is a redirect-based gate in requireProfile()
--     (src/lib/auth/session.ts) — the same tier as the existing
--     must_change_password and profile_completed checks, NOT a
--     database-level aal2 requirement threaded into every table's RLS
--     policies. Consistent with how this codebase already treats those
--     two checks as sufficient at the app layer; revisit if a future
--     phase decides admin-table RLS itself needs to require aal2 (e.g.
--     via `(auth.jwt()->>'aal') = 'aal2'`) for defense-in-depth.
--   - The one real schema gap is FR-AUTH-05's inactivity timeout, still
--     hardcoded to 30 minutes in InactivityLogout's default parameter
--     (src/components/auth/inactivity-logout.tsx) since Phase 7 — that
--     becomes the same kind of Admin-configurable organization_settings
--     knob as the payroll/document-expiry/performance-cycle ones before it.

-- ---------------------------------------------------------------------
-- organization_settings — one more Admin-configurable knob, same table
-- Phase 3/9/11 (0004/0012/0013) already extended.
-- ---------------------------------------------------------------------
alter table public.organization_settings
  add column inactivity_timeout_minutes integer not null default 30
    constraint organization_settings_inactivity_timeout_minutes_check
      check (inactivity_timeout_minutes > 0);

comment on column public.organization_settings.inactivity_timeout_minutes is
  'FR-AUTH-05. Read by every gated layout ((admin)/(employee)/(super-admin)) and passed into <InactivityLogout timeoutMinutes=...>. Default of 30 matches the previously-hardcoded value, so existing sessions see no behavior change until an Admin visits /admin/settings and changes it.';
