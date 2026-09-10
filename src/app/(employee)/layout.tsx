import type { Metadata, Viewport } from "next";
import { requireProfile, requireRole } from "@/lib/auth/session";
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

  return (
    <>
      <PwaRegister />
      <EmployeeShell profileId={profile.id}>{children}</EmployeeShell>
    </>
  );
}
