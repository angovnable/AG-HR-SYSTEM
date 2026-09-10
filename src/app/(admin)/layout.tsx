import { requireProfile, requireRole } from "@/lib/auth/session";
import { AdminShell } from "@/components/admin/admin-shell";

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const profile = await requireProfile();
  requireRole(profile, ["org_admin", "hr_admin", "super_admin"]);

  return (
    <AdminShell role={profile.role} profileId={profile.id}>
      {children}
    </AdminShell>
  );
}
