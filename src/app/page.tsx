import { redirect } from "next/navigation";
import { getCurrentProfile } from "@/lib/auth/session";

export default async function Home() {
  const profile = await getCurrentProfile();

  if (!profile) redirect("/login");
  if (profile.status === "inactive") redirect("/login?deactivated=1");
  if (profile.must_change_password) redirect("/change-password");
  if (profile.role === "employee" && !profile.profile_completed) {
    redirect("/complete-profile");
  }
  if (profile.role === "employee") redirect("/me");
  if (profile.role === "super_admin") redirect("/super-admin");
  redirect("/admin");
}
