"use server";

import { createClient } from "@/lib/supabase/server";
import { getCurrentProfile } from "@/lib/auth/session";

/**
 * FR-REP-04 names security-relevant admin actions as an audit-trail
 * category, same tier as salary changes (lib/payroll/actions.ts) and
 * disciplinary actions (lib/disciplinary/actions.ts). Enrolling,
 * disabling, or falling back to a recovery code are exactly that kind of
 * action for this phase.
 *
 * Uses getCurrentProfile() rather than requireProfile(): this can run
 * mid-MFA-flow, on /mfa-enroll or /mfa-challenge, before requireProfile()'s
 * own MFA gate would resolve — same reasoning as confirmPasswordChanged()
 * and completeProfile() in lib/auth/actions.ts.
 *
 * All three roles this ever fires for (org_admin/hr_admin/super_admin)
 * satisfy audit_log's insert policy (is_org_staff() or is_super_admin())
 * for their own row, so this goes through the normal RLS-scoped client,
 * not the service-role admin client.
 */
export async function logMfaEvent(
  action: "mfa_enrolled" | "mfa_disabled" | "mfa_recovery_code_used",
): Promise<{ ok: true } | { ok: false; error: string }> {
  const requester = await getCurrentProfile();
  if (!requester) return { ok: false, error: "Not signed in." };

  const supabase = await createClient();
  const { error } = await supabase.from("audit_log").insert({
    organization_id: requester.organization_id,
    actor_id: requester.id,
    action,
    target_table: "profiles",
    target_id: requester.id,
  });

  // Audit log failures are intentionally not surfaced as a hard error to
  // the MFA flow itself — same call disciplinary/actions.ts makes: the
  // primary action (enrolling/disabling 2FA) already succeeded against
  // Supabase Auth, and a silent log failure shouldn't strand someone
  // mid-enrollment.
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}
