"use client";

import { useState } from "react";
import { Check, Copy, KeyRound } from "lucide-react";
import { resetEmployeePassword } from "@/lib/auth/actions";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

type Step = "idle" | "confirm" | "done";

/**
 * Admin-regenerated password. Three steps so it can't happen by accident:
 * the button, an explicit confirmation that says what will happen, then the
 * new temporary password shown ONCE (it is never stored; closing the panel
 * discards it). The employee must replace it at next sign-in.
 */
export function ResetPasswordCard({ employeeId, employeeName }: { employeeId: string; employeeName: string }) {
  const [step, setStep] = useState<Step>("idle");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [password, setPassword] = useState<string | null>(null);
  const [emailed, setEmailed] = useState(false);
  const [copied, setCopied] = useState(false);

  async function handleReset() {
    setLoading(true);
    setError(null);
    const result = await resetEmployeePassword(employeeId);
    setLoading(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setPassword(result.temporaryPassword);
    setEmailed(result.emailed);
    setStep("done");
  }

  async function handleCopy() {
    if (!password) return;
    try {
      await navigator.clipboard.writeText(password);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard can be blocked (older iOS, insecure context); the password is
      // shown on screen and can be selected by hand.
    }
  }

  function close() {
    setStep("idle");
    setPassword(null);
    setCopied(false);
    setError(null);
  }

  return (
    <Card className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">Password</h2>
          <p className="text-xs text-muted">
            Generate a new temporary password if {employeeName} is locked out or has forgotten theirs.
          </p>
        </div>
        {step === "idle" && (
          <Button type="button" variant="secondary" onClick={() => setStep("confirm")}>
            <KeyRound size={16} />
            Reset password
          </Button>
        )}
      </div>

      {error && <p className="rounded-lg bg-status-red-bg px-3 py-2 text-sm text-status-red">{error}</p>}

      {step === "confirm" && (
        <div className="space-y-3 rounded-lg border border-border bg-background p-3">
          <p className="text-sm">
            Reset the password for <span className="font-medium">{employeeName}</span>? Their current password will stop
            working immediately, and they will have to choose a new one when they sign in.
          </p>
          <div className="flex gap-2">
            <Button type="button" variant="danger" loading={loading} onClick={handleReset}>
              Yes, reset password
            </Button>
            <Button type="button" variant="secondary" disabled={loading} onClick={close}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {step === "done" && password && (
        <div className="space-y-3 rounded-lg border border-border bg-background p-3">
          <p className="text-sm font-medium text-status-green">Password reset for {employeeName}.</p>
          <div>
            <p className="text-xs text-muted">New temporary password</p>
            <div className="mt-1 flex items-center gap-2">
              <p className="flex-1 select-all break-all rounded-lg bg-surface px-3 py-2 font-mono text-sm">{password}</p>
              <Button type="button" variant="secondary" onClick={handleCopy} aria-label="Copy password">
                {copied ? <Check size={16} /> : <Copy size={16} />}
              </Button>
            </div>
          </div>
          <p className="text-xs text-muted">
            {emailed
              ? `It was also emailed to ${employeeName}. `
              : `No email provider is connected yet, so this was not emailed — share it with ${employeeName} directly. `}
            This is the only time it is shown. They will be asked to replace it on sign-in.
          </p>
          <Button type="button" onClick={close}>
            Done
          </Button>
        </div>
      )}
    </Card>
  );
}
