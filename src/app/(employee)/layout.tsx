import type { Metadata, Viewport } from "next";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { EmployeeShell } from "@/components/employee/employee-shell";
import { PwaRegister } from "@/components/employee/pwa-register";

export const metadata: Metadata = {
  manifest: "/manifest.json",
};

export const viewport: Viewport = {
  themeColor: "#1F4E5F",
};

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

  return (
    <>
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
