"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { logMfaEvent } from "@/lib/auth/mfa-actions";
import { formatBackupCode } from "@/lib/auth/backup-codes";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

type Status = "loading" | "enrolled" | "not-enrolled";

/**
 * FR-SEC-02/03 — "account settings page to re-enroll/disable." Reads its
 * own status client-side (supabase.auth.mfa.*) rather than taking it as a
 * prop from the server component, since MFA factor state lives in
 * Supabase Auth, not a public-schema table the settings page's own
 * server-side query already touches.
 *
 * "Re-auth required to disable" is satisfied by construction here rather
 * than as an extra step: unenrolling a *verified* factor requires the
 * session to already be at aal2, and every org_admin/hr_admin/super_admin
 * session reaching /admin/settings at all has already cleared
 * requireProfile()'s MFA gate (session.ts) to get here — so simply being
 * able to see this card means the re-auth already happened this session.
 */
export function MfaSecurityCard() {
  const router = useRouter();
  const [status, setStatus] = useState<Status>("loading");
  const [backupCodesRemaining, setBackupCodesRemaining] = useState<number | null>(null);
  const [disabling, setDisabling] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [regeneratedCodes, setRegeneratedCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      const supabase = createClient();
      const { data: factors } = await supabase.auth.mfa.listFactors();
      if (cancelled) return;

      // `.totp` from listFactors() only ever contains verified factors.
      const hasVerifiedTotp = (factors?.totp ?? []).length > 0;
      setStatus(hasVerifiedTotp ? "enrolled" : "not-enrolled");
      if (!hasVerifiedTotp) return;

      const { data: recoveryStatus } = await supabase.auth.mfa.recoveryCodes.getStatus();
      if (!cancelled && recoveryStatus) setBackupCodesRemaining(recoveryStatus.remaining);
    }

    load();
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleDisable() {
    setError(null);
    setDisabling(true);

    const supabase = createClient();
    const { data: factors } = await supabase.auth.mfa.listFactors();
    for (const factor of factors?.totp ?? []) {
      await supabase.auth.mfa.unenroll({ factorId: factor.id });
    }
    await supabase.auth.mfa.recoveryCodes.unenroll();

    await logMfaEvent("mfa_disabled");
    router.replace("/mfa-enroll");
    router.refresh();
  }

  async function handleRegenerate() {
    setError(null);
    setRegeneratedCodes(null);
    setRegenerating(true);

    const supabase = createClient();
    const { data, error: regenError } = await supabase.auth.mfa.recoveryCodes.regenerate();

    setRegenerating(false);
    if (regenError || !data) {
      setError("Couldn't regenerate backup codes. Try again in a moment.");
      return;
    }
    setRegeneratedCodes(data.codes);
    setBackupCodesRemaining(data.total);
  }

  if (status === "loading") return null;

  return (
    <Card className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium">Two-factor authentication</p>
        <span
          className={cn(
            "rounded-full px-2.5 py-1 text-xs font-medium",
            status === "enrolled"
              ? "bg-status-green-bg text-status-green"
              : "bg-status-amber-bg text-status-amber",
          )}
        >
          {status === "enrolled" ? "Enabled" : "Not set up"}
        </span>
      </div>

      {status === "not-enrolled" && (
        <>
          <p className="text-sm text-muted">
            Your role requires two-factor authentication — you&apos;ll be
            asked to set it up the next time you sign in.
          </p>
          <Link href="/mfa-enroll" className="text-sm text-primary underline">
            Set up now
          </Link>
        </>
      )}

      {status === "enrolled" && (
        <>
          {backupCodesRemaining !== null && (
            <p className="text-sm text-muted">
              {backupCodesRemaining} backup code{backupCodesRemaining === 1 ? "" : "s"} remaining.
            </p>
          )}
          {error && (
            <p className="rounded-lg bg-status-red-bg px-3 py-2 text-sm text-status-red">
              {error}
            </p>
          )}
          {regeneratedCodes && (
            <div className="space-y-2">
              <p className="text-sm text-status-amber">
                New backup codes — save these now, they won&apos;t be shown
                again. Your old codes no longer work.
              </p>
              <div className="grid grid-cols-2 gap-2 rounded-lg bg-background p-3 font-mono text-sm">
                {regeneratedCodes.map((c) => (
                  <span key={c}>{formatBackupCode(c)}</span>
                ))}
              </div>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              loading={regenerating}
              onClick={handleRegenerate}
            >
              Regenerate backup codes
            </Button>
            <Button type="button" variant="danger" loading={disabling} onClick={handleDisable}>
              Disable 2FA
            </Button>
          </div>
          <p className="text-xs text-muted">
            Since your role requires 2FA, disabling immediately sends you to
            set it up again with a new authenticator app and a fresh set of
            backup codes.
          </p>
        </>
      )}
    </Card>
  );
}
