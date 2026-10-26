import type { Metadata, Viewport } from "next";
import { getCurrentProfile, requireProfile, requireRole } from "@/lib/auth/session";
import { getOrganizationTheme } from "@/lib/branding/queries";
import { ThemeStyle } from "@/components/theme/theme-style";
import { DEFAULT_THEME } from "@/lib/branding/theme";
import { createClient } from "@/lib/supabase/server";
import { EmployeeShell } from "@/components/employee/employee-shell";
import { PwaRegister } from "@/components/employee/pwa-register";

export const metadata: Metadata = {
  manifest: "/manifest.json",
};

// The browser / phone status bar takes the organisation's primary colour.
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

export default async function EmployeeLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const profile = await requireProfile();
  requireRole(profile, ["employee"]);

  // FR-AUTH-05 (Phase 15) — see (admin)/layout.tsx for the same fetch.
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
      <PwaRegister />
      <EmployeeShell
        profileId={profile.id}
        inactivityTimeoutMinutes={settings?.inactivity_timeout_minutes ?? 30}
      >
        {children}
      </EmployeeShell>
    </>
  );
}
