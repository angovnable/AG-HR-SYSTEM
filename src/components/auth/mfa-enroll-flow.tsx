"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { logMfaEvent } from "@/lib/auth/mfa-actions";
import { formatBackupCode } from "@/lib/auth/backup-codes";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";

type Step = "loading" | "scan" | "backup-codes" | "fatal-error";

export function MfaEnrollFlow() {
  const router = useRouter();
  const [step, setStep] = useState<Step>("loading");
  const [fatalError, setFatalError] = useState<string | null>(null);

  // TOTP enrollment state
  const [factorId, setFactorId] = useState<string | null>(null);
  const [qrCode, setQrCode] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);

  // Backup-codes state
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [backupCodesWarning, setBackupCodesWarning] = useState<string | null>(null);
  const [confirmedSaved, setConfirmedSaved] = useState(false);
  const [finishing, setFinishing] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function startEnrollment() {
      const supabase = createClient();

      // Clean up any unverified TOTP factor left over from an abandoned
      // attempt (e.g. the person closed the tab before scanning) before
      // starting fresh — an unverified factor can be unenrolled at aal1,
      // unlike a verified one. Verified factors are left untouched; if one
      // already existed, getMfaGateStatus() wouldn't have sent us here.
      //
      // listFactors()'s per-type arrays (e.g. `.totp`) are typed to only
      // ever contain verified factors — `.all` is the one place an
      // unverified factor shows up, so that's what this filters.
      const { data: existing } = await supabase.auth.mfa.listFactors();
      const staleTotp =
        existing?.all.filter((f) => f.factor_type === "totp" && f.status === "unverified") ?? [];
      for (const factor of staleTotp) {
        await supabase.auth.mfa.unenroll({ factorId: factor.id });
      }

      const { data, error } = await supabase.auth.mfa.enroll({
        factorType: "totp",
        friendlyName: "Authenticator app",
      });

      if (cancelled) return;
      if (error || !data) {
        setFatalError(error?.message ?? "Could not start enrollment. Please try again.");
        setStep("fatal-error");
        return;
      }

      setFactorId(data.id);
      setQrCode(data.totp.qr_code);
      setSecret(data.totp.secret);
      setStep("scan");
    }

    startEnrollment();
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleVerify(e: React.FormEvent) {
    e.preventDefault();
    if (!factorId) return;
    setVerifyError(null);
    setVerifying(true);

    const supabase = createClient();
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });

    if (error) {
      setVerifyError("Incorrect code. Check your authenticator app and try again.");
      setVerifying(false);
      return;
    }

    // Session is now aal2 — recoveryCodes.generate() requires that.
    const { data: recovery, error: recoveryError } = await supabase.auth.mfa.recoveryCodes.generate({
      friendlyName: "Backup codes",
    });

    if (recoveryError || !recovery) {
      // Soft failure: TOTP is verified and active either way. Backup
      // codes are a convenience for a lost device, not the primary
      // factor, so don't block completing enrollment over this — but do
      // say so plainly rather than silently skipping the step.
      setBackupCodesWarning(
        "Two-factor authentication is now active, but backup codes couldn't be generated right now. You can try again later from Settings.",
      );
      setStep("backup-codes");
      setVerifying(false);
      return;
    }

    setBackupCodes(recovery.codes);
    setStep("backup-codes");
    setVerifying(false);
  }

  async function handleFinish() {
    setFinishing(true);
    await logMfaEvent("mfa_enrolled");
    router.replace("/");
    router.refresh();
  }

  if (step === "loading") {
    return (
      <Card className="flex items-center justify-center py-10 text-sm text-muted">
        Preparing enrollment…
      </Card>
    );
  }

  if (step === "fatal-error") {
    return (
      <Card className="space-y-3">
        <p className="rounded-lg bg-status-red-bg px-3 py-2 text-sm text-status-red">
          {fatalError}
        </p>
        <Button className="w-full" onClick={() => window.location.reload()}>
          Try again
        </Button>
      </Card>
    );
  }

  if (step === "scan") {
    return (
      <Card>
        <form onSubmit={handleVerify} className="space-y-4">
          {verifyError && (
            <p className="rounded-lg bg-status-red-bg px-3 py-2 text-sm text-status-red">
              {verifyError}
            </p>
          )}
          {qrCode && (
            // qr_code is an SVG data URI returned directly by
            // supabase.auth.mfa.enroll() — safe to use as an <img> src.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={qrCode}
              alt="Scan this QR code with your authenticator app"
              className="mx-auto h-48 w-48 rounded-lg border border-border bg-white p-2"
            />
          )}
          {secret && (
            <div className="text-center">
              <p className="text-xs text-muted">Can&apos;t scan? Enter this code manually:</p>
              <p className="mt-1 break-all rounded-lg bg-background px-3 py-2 font-mono text-sm">
                {secret}
              </p>
            </div>
          )}
          <div>
            <Label htmlFor="code">6-digit code from your app</Label>
            <Input
              id="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              required
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            />
          </div>
          <Button type="submit" className="w-full" loading={verifying} disabled={code.length !== 6}>
            Verify and continue
          </Button>
        </form>
      </Card>
    );
  }

  // step === "backup-codes"
  return (
    <Card className="space-y-4">
      {backupCodesWarning ? (
        <p className="rounded-lg bg-status-amber-bg px-3 py-2 text-sm text-status-amber">
          {backupCodesWarning}
        </p>
      ) : (
        <>
          <div>
            <p className="text-sm font-medium">Save your backup codes</p>
            <p className="mt-1 text-sm text-muted">
              If you lose access to your authenticator app, one of these
              single-use codes will get you back in. Each code works once.
              They&apos;re shown only this one time.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2 rounded-lg bg-background p-3 font-mono text-sm">
            {backupCodes?.map((c) => (
              <span key={c}>{formatBackupCode(c)}</span>
            ))}
          </div>
          <Button
            type="button"
            variant="secondary"
            className="w-full"
            onClick={() =>
              navigator.clipboard.writeText(
                (backupCodes ?? []).map(formatBackupCode).join("\n"),
              )
            }
          >
            Copy codes
          </Button>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={confirmedSaved}
              onChange={(e) => setConfirmedSaved(e.target.checked)}
            />
            I&apos;ve saved these codes somewhere safe.
          </label>
        </>
      )}
      <Button
        type="button"
        className="w-full"
        loading={finishing}
        disabled={!backupCodesWarning && !confirmedSaved}
        onClick={handleFinish}
      >
        Continue
      </Button>
    </Card>
  );
}
