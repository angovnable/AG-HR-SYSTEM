import { requireProfile, requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { AdminShell } from "@/components/admin/admin-shell";

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const profile = await requireProfile();
  requireRole(profile, ["org_admin", "hr_admin", "super_admin"]);

  // FR-AUTH-05 (Phase 15) — Admin-configurable inactivity timeout, same
  // per-org-settings-row fetch /admin/settings itself already does.
  // Falls back to the pre-Phase-15 default of 30 if the row can't be read
  // for any reason, rather than leaving the session with no timeout.
  const supabase = await createClient();
  const { data: settings } = await supabase
    .from("organization_settings")
    .select("inactivity_timeout_minutes")
    .eq("organization_id", profile.organization_id)
    .single();

  return (
    <AdminShell
      role={profile.role}
      profileId={profile.id}
      inactivityTimeoutMinutes={settings?.inactivity_timeout_minutes ?? 30}
    >
      {children}
    </AdminShell>
  );
}
