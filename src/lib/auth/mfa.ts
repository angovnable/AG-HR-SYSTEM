import type { Role } from "@/lib/types/enums";

/**
 * FR-SEC-02 — "mandatory for admin roles only (org_admin, hr_admin,
 * super_admin)." Employee is deliberately excluded: the Extension Guide
 * confirms 2FA stays optional for that role in v1 — the self-service
 * portal holds personal data (payslips, documents) but not org-wide
 * control, unlike the three roles here. Nothing in the Employee shell
 * links to /mfa-enroll, so in practice no employee will stumble onto it,
 * but the route itself doesn't hard-block them either (see its page for
 * why) — "optional", not "forbidden".
 */
export const MFA_REQUIRED_ROLES: Role[] = ["org_admin", "hr_admin", "super_admin"];

type AssuranceLevel = {
  currentLevel: string | null;
  nextLevel: string | null;
};

/**
 * Pure decision function shared by the server-side gate (requireProfile()
 * in session.ts, evaluated on every request to a gated route — the thing
 * that actually enforces this) and the client-side post-login redirect
 * (login-form.tsx, an optimistic UX shortcut right after sign-in so the
 * person doesn't bounce through an extra page load). Kept as one
 * standalone function, not inlined in either caller, so the two stay in
 * sync and so the decision is unit-testable without a live Supabase
 * session.
 *
 * `aal` is null when the assurance-level lookup itself failed (a
 * transient Supabase error) — treated as "ok" (fail OPEN) rather than
 * locking every admin out of the whole app over one bad request. Same
 * trade-off organization_settings lookups elsewhere in this codebase make
 * (see 0005_leave.sql's "defensive fallback only" comment) — a real
 * outage still shows in the Supabase Auth logs, it just doesn't also
 * take down every admin session at once.
 */
export function mfaGateStatus(
  aal: AssuranceLevel | null,
): "needs_enrollment" | "needs_challenge" | "ok" {
  if (!aal) return "ok";
  if (aal.nextLevel !== "aal2") return "needs_enrollment";
  if (aal.currentLevel !== aal.nextLevel) return "needs_challenge";
  return "ok";
}
