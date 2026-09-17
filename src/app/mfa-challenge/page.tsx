import { redirect } from "next/navigation";
import { getCurrentProfile, getMfaGateStatus } from "@/lib/auth/session";
import { MfaChallengeFlow } from "@/components/auth/mfa-challenge-flow";

/**
 * FR-SEC-02 — reached via requireProfile()'s redirect when a verified
 * TOTP factor exists but the current session is still at aal1 (a fresh
 * password sign-in). Same "no requireProfile() here" reasoning as
 * /mfa-enroll's page — see that file's comment.
 */
export default async function MfaChallengePage() {
  const profile = await getCurrentProfile();
  if (!profile) redirect("/login");

  const status = await getMfaGateStatus();
  if (status === "needs_enrollment") redirect("/mfa-enroll");
  if (status === "ok") redirect("/");

  return (
    <div className="flex flex-1 items-center justify-center px-4">
      <div className="w-full max-w-sm space-y-6">
        <div className="text-center">
          <h1 className="text-xl font-semibold text-primary">
            Two-factor verification
          </h1>
          <p className="mt-1 text-sm text-muted">
            Enter the code from your authenticator app to continue.
          </p>
        </div>
        <MfaChallengeFlow />
      </div>
    </div>
  );
}
