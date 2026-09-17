import "server-only";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { MFA_REQUIRED_ROLES, mfaGateStatus } from "@/lib/auth/mfa";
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
 * hasn't finished onboarding -> /complete-profile; admin role without a
 * completed MFA challenge this session -> /mfa-enroll or /mfa-challenge
 * (FR-SEC-02, Phase 15). Call this from every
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
  if (MFA_REQUIRED_ROLES.includes(profile.role)) {
    const status = await getMfaGateStatus();
    if (status === "needs_enrollment") redirect("/mfa-enroll");
    if (status === "needs_challenge") redirect("/mfa-challenge");
  }
  return profile;
}

/** Use after requireProfile() when a route is further restricted to specific roles. */
export function requireRole(profile: Profile, allowed: Role[]) {
  if (!allowed.includes(profile.role)) redirect("/");
}

/**
 * Where the CURRENT session stands against FR-SEC-02's MFA requirement.
 * Exported (not just called from inside requireProfile()) so /mfa-enroll
 * and /mfa-challenge can each guard themselves against the other's
 * condition and against "already done" — without either of them calling
 * requireProfile() itself, which would just redirect straight back to
 * whichever of them is currently rendering.
 */
export async function getMfaGateStatus() {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  return mfaGateStatus(error ? null : data);
}
