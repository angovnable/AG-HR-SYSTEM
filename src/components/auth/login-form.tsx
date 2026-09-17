"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { MFA_REQUIRED_ROLES, mfaGateStatus } from "@/lib/auth/mfa";
import type { Role } from "@/lib/types/enums";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

export function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const notice = searchParams.get("timeout")
    ? "You were signed out after a period of inactivity."
    : searchParams.get("deactivated")
      ? "This account has been deactivated. Contact your administrator."
      : null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const supabase = createClient();
    const { data, error: signInError } =
      await supabase.auth.signInWithPassword({ email, password });

    if (signInError || !data.user) {
      setError("Incorrect email or password.");
      setLoading(false);
      return;
    }

    const { data: profile } = await supabase
      .from("profiles")
      .select("role, status, must_change_password, profile_completed")
      .eq("id", data.user.id)
      .single();

    if (!profile || profile.status === "inactive") {
      await supabase.auth.signOut();
      setError("This account has been deactivated. Contact your administrator.");
      setLoading(false);
      return;
    }

    if (profile.must_change_password) {
      router.replace("/change-password");
    } else if (profile.role === "employee" && !profile.profile_completed) {
      router.replace("/complete-profile");
    } else if (MFA_REQUIRED_ROLES.includes(profile.role as Role)) {
      // FR-SEC-02 — mirrors requireProfile()'s server-side gate
      // (lib/auth/session.ts), which is the check that actually enforces
      // this; this is just an optimistic shortcut so a fresh sign-in
      // lands on /mfa-enroll or /mfa-challenge directly instead of
      // bouncing through /admin first.
      const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      const gate = mfaGateStatus(aal ?? null);
      if (gate === "needs_enrollment") {
        router.replace("/mfa-enroll");
      } else if (gate === "needs_challenge") {
        router.replace("/mfa-challenge");
      } else {
        router.replace("/admin");
      }
    } else if (profile.role === "employee") {
      router.replace("/me");
    } else {
      router.replace("/admin");
    }
    router.refresh();
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {notice && (
        <p className="rounded-lg bg-status-amber-bg px-3 py-2 text-sm text-status-amber">
          {notice}
        </p>
      )}
      {error && (
        <p className="rounded-lg bg-status-red-bg px-3 py-2 text-sm text-status-red">
          {error}
        </p>
      )}
      <div>
        <Label htmlFor="email">Email</Label>
        <Input
          id="email"
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </div>
      <div>
        <Label htmlFor="password">Password</Label>
        <Input
          id="password"
          type="password"
          required
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </div>
      <Button type="submit" className="w-full" loading={loading}>
        Sign in
      </Button>
    </form>
  );
}
