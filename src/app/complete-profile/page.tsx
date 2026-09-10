import { redirect } from "next/navigation";
import { getCurrentProfile } from "@/lib/auth/session";
import { CompleteProfileForm } from "@/components/auth/complete-profile-form";

export default async function CompleteProfilePage() {
  const profile = await getCurrentProfile();
  if (!profile) redirect("/login");
  if (profile.must_change_password) redirect("/change-password");
  if (profile.role !== "employee" || profile.profile_completed) {
    redirect(profile.role === "employee" ? "/me" : "/admin");
  }

  return (
    <div className="flex flex-1 items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm space-y-6">
        <div className="text-center">
          <h1 className="text-xl font-semibold text-primary">
            Complete your profile
          </h1>
          <p className="mt-1 text-sm text-muted">
            Just a few details before you get started.
          </p>
        </div>
        <CompleteProfileForm />
      </div>
    </div>
  );
}
