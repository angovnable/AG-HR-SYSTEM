import { requireProfile, requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { SuperAdminShell } from "@/components/super-admin/super-admin-shell";

export default async function SuperAdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const profile = await requireProfile();
  requireRole(profile, ["super_admin"]);

  // FR-AUTH-05 (Phase 15) — a super_admin still has a home organization_id
  // (0002_profiles_and_auth.sql: not null on every profile), so this reads
  // that org's row rather than any org the RLS "is_super_admin() bypasses
  // the org filter" clause would otherwise make visible — a plain
  // `.select().single()` with no `.eq("organization_id", ...)` would try
  // to collapse every organization's row into one and error once a
  // second organization exists.
  const supabase = await createClient();
  const { data: settings } = await supabase
    .from("organization_settings")
    .select("inactivity_timeout_minutes")
    .eq("organization_id", profile.organization_id)
    .single();

  return (
    <SuperAdminShell inactivityTimeoutMinutes={settings?.inactivity_timeout_minutes ?? 30}>
      {children}
    </SuperAdminShell>
  );
}
