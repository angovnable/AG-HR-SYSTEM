import { requireProfile, requireRole } from "@/lib/auth/session";
import { SuperAdminShell } from "@/components/super-admin/super-admin-shell";

export default async function SuperAdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const profile = await requireProfile();
  requireRole(profile, ["super_admin"]);

  return <SuperAdminShell>{children}</SuperAdminShell>;
}
