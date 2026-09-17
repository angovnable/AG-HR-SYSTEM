import { redirect } from "next/navigation";
import { getCurrentProfile, getMfaGateStatus } from "@/lib/auth/session";
import { MfaEnrollFlow } from "@/components/auth/mfa-enroll-flow";

/**
 * FR-SEC-02 — reached either via requireProfile()'s redirect (an
 * org_admin/hr_admin/super_admin with no verified TOTP factor yet) or
 * directly by URL. Deliberately does NOT call requireProfile() itself —
 * that would just redirect straight back here. getMfaGateStatus() alone
 * covers the two "wrong state" cases: already enrolled and stepped up
 * (send them on), or enrolled but this session hasn't verified yet (send
 * them to the challenge instead).
 *
 * No role check here: an employee landing on this URL directly is not
 * blocked (2FA is "optional", not "forbidden", for that role in v1 — see
 * lib/auth/mfa.ts) — but nothing in the Employee shell links here, so in
 * practice this only ever gets used by the three roles it's built for.
 */
export default async function MfaEnrollPage() {
  const profile = await getCurrentProfile();
  if (!profile) redirect("/login");

  const status = await getMfaGateStatus();
  if (status === "needs_challenge") redirect("/mfa-challenge");
  if (status === "ok") redirect("/");

  return (
    <div className="flex flex-1 items-center justify-center px-4 py-8">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center">
          <h1 className="text-xl font-semibold text-primary">
            Set up two-factor authentication
          </h1>
          <p className="mt-1 text-sm text-muted">
            Your role requires a second sign-in step. Scan the QR code below
            with an authenticator app (e.g. Google Authenticator, Authy) to
            continue.
          </p>
        </div>
        <MfaEnrollFlow />
      </div>
    </div>
  );
}
