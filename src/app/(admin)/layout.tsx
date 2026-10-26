import type { Viewport } from "next";
import { getCurrentProfile, requireProfile, requireRole } from "@/lib/auth/session";
import { getOrganizationTheme } from "@/lib/branding/queries";
import { ThemeStyle } from "@/components/theme/theme-style";
import { DEFAULT_THEME } from "@/lib/branding/theme";
import { createClient } from "@/lib/supabase/server";
import { AdminShell } from "@/components/admin/admin-shell";

export async function generateViewport(): Promise<Viewport> {
  const profile = await getCurrentProfile();
  const theme = profile ? await getOrganizationTheme(await createClient(), profile.organization_id) : DEFAULT_THEME;
  return {
    width: "device-width",
    initialScale: 1,
    viewportFit: "cover",
    themeColor: theme.primary,
  };
}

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

  const theme = await getOrganizationTheme(supabase, profile.organization_id);

  return (
    <>
      <ThemeStyle theme={theme} />
      <AdminShell
        role={profile.role}
        profileId={profile.id}
        inactivityTimeoutMinutes={settings?.inactivity_timeout_minutes ?? 30}
      >
        {children}
      </AdminShell>
    </>
  );
}
