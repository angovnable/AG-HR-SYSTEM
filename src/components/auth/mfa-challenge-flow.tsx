"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { logMfaEvent } from "@/lib/auth/mfa-actions";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

type Mode = "loading" | "totp" | "recovery";

export function MfaChallengeFlow() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("loading");
  const [totpFactorId, setTotpFactorId] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function loadFactor() {
      const supabase = createClient();
      const { data } = await supabase.auth.mfa.listFactors();
      if (cancelled) return;

      // `.totp` from listFactors() only ever contains verified factors
      // (unverified ones only show up in `.all`), so the first entry here
      // is exactly the factor to challenge.
      const verifiedTotp = data?.totp?.[0];
      if (verifiedTotp) {
        setTotpFactorId(verifiedTotp.id);
        setMode("totp");
      } else {
        // No TOTP factor to challenge (e.g. a prior recovery-code use
        // already cleared it) — the only path left is a recovery code.
        setMode("recovery");
      }
    }

    loadFactor();
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleTotpSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!totpFactorId) return;
    setError(null);
    setSubmitting(true);

    const supabase = createClient();
    const { error: verifyError } = await supabase.auth.mfa.challengeAndVerify({
      factorId: totpFactorId,
      code,
    });

    if (verifyError) {
      setError("Incorrect code. Check your authenticator app and try again.");
      setSubmitting(false);
      return;
    }

    router.replace("/");
    router.refresh();
  }

  async function handleRecoverySubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    const supabase = createClient();
    const { error: verifyError } = await supabase.auth.mfa.recoveryCodes.verify({ code });

    if (verifyError) {
      setError(
        "That backup code didn't work. Each code only works once — check for typos, or contact your administrator if you're out of codes.",
      );
      setSubmitting(false);
      return;
    }

    // A spent backup code means the authenticator app is presumed lost —
    // wipe both the old TOTP factor and the now-partially-used backup-code
    // set (session is aal2 now, so both unenrolls are permitted) rather
    // than leaving a stale factor around, so the person is sent through a
    // full fresh enrollment (new QR code, new backup codes) instead of
    // limping along on the old, compromised authenticator.
    // `.totp` from listFactors() only ever contains verified factors, so
    // no extra status filter is needed here.
    const { data: factors } = await supabase.auth.mfa.listFactors();
    for (const factor of factors?.totp ?? []) {
      await supabase.auth.mfa.unenroll({ factorId: factor.id });
    }
    await supabase.auth.mfa.recoveryCodes.unenroll();

    await logMfaEvent("mfa_recovery_code_used");
    router.replace("/mfa-enroll");
    router.refresh();
  }

  if (mode === "loading") return null;

  if (mode === "recovery") {
    return (
      <form onSubmit={handleRecoverySubmit} className="space-y-4">
        {error && (
          <p className="rounded-lg bg-status-red-bg px-3 py-2 text-sm text-status-red">
            {error}
          </p>
        )}
        <div>
          <Label htmlFor="backup-code">Backup code</Label>
          <Input
            id="backup-code"
            autoComplete="one-time-code"
            required
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
          <p className="mt-1 text-xs text-muted">
            Using a backup code will reset two-factor authentication on this
            account — you&apos;ll set up a new authenticator app right after.
          </p>
        </div>
        <Button type="submit" className="w-full" loading={submitting}>
          Verify
        </Button>
        {totpFactorId && (
          <button
            type="button"
            className="w-full text-center text-sm text-primary underline"
            onClick={() => {
              setError(null);
              setCode("");
              setMode("totp");
            }}
          >
            Use my authenticator app instead
          </button>
        )}
      </form>
    );
  }

  return (
    <form onSubmit={handleTotpSubmit} className="space-y-4">
      {error && (
        <p className="rounded-lg bg-status-red-bg px-3 py-2 text-sm text-status-red">
          {error}
        </p>
      )}
      <div>
        <Label htmlFor="code">6-digit code</Label>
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
      <Button type="submit" className="w-full" loading={submitting} disabled={code.length !== 6}>
        Verify
      </Button>
      <button
        type="button"
        className="w-full text-center text-sm text-primary underline"
        onClick={() => {
          setError(null);
          setCode("");
          setMode("recovery");
        }}
      >
        Lost access to your authenticator? Use a backup code
      </button>
    </form>
  );
}
