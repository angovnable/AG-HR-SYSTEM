import "server-only";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/types/database.types";
import type { Role, RowStatus } from "@/lib/types/enums";

/**
 * Database.Tables.profiles.Row narrows role/status to plain `string`
 * (see src/lib/types/enums.ts for why). Profile is the shared shape
 * every gated route/component reads role and status from, so it's
 * narrowed once here — via the hand-maintained Role/RowStatus unions —
 * rather than casting at each of the many call sites that consume it.
 */
export type Profile = Omit<
  Database["public"]["Tables"]["profiles"]["Row"],
  "role" | "status"
> & {
  role: Role;
  status: RowStatus;
};

/** Null if there is no signed-in user, or no profile row exists yet. */
export async function getCurrentProfile(): Promise<Profile | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: profile } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .single<Profile>();

  return profile;
}

/**
 * The shared entry check for every gated route: not signed in -> /login;
 * signed in but must change password -> /change-password; employee who
 * hasn't finished onboarding -> /complete-profile. Call this from every
 * (admin)/(employee)/(super-admin) layout before checking role.
 */
export async function requireProfile(): Promise<Profile> {
  const profile = await getCurrentProfile();
  if (!profile) redirect("/login");
  if (profile.status === "inactive") redirect("/login?deactivated=1");
  if (profile.must_change_password) redirect("/change-password");
  if (profile.role === "employee" && !profile.profile_completed) {
    redirect("/complete-profile");
  }
  return profile;
}

/** Use after requireProfile() when a route is further restricted to specific roles. */
export function requireRole(profile: Profile, allowed: Role[]) {
  if (!allowed.includes(profile.role)) redirect("/");
}
