"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createOrganizationWithAdmin } from "@/lib/auth/actions";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";

export function CreateOrganizationForm() {
  const router = useRouter();
  const [organizationName, setOrganizationName] = useState("");
  const [fullName, setFullName] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<{ temporaryPassword: string } | null>(
    null,
  );

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const outcome = await createOrganizationWithAdmin({
      organizationName,
      fullName,
      username,
      email,
    });

    setLoading(false);
    if (!outcome.ok) {
      setError(outcome.error);
      return;
    }
    setResult({ temporaryPassword: outcome.temporaryPassword });
  }

  if (result) {
    return (
      <Card className="space-y-4">
        <p className="text-sm font-medium text-status-green">
          {organizationName} created, with {fullName} as Org Admin.
        </p>
        <div>
          <p className="text-sm text-muted">Org Admin temporary password</p>
          <p className="mt-1 rounded-lg bg-background px-3 py-2 font-mono text-sm">
            {result.temporaryPassword}
          </p>
          <p className="mt-2 text-xs text-muted">
            No email provider is connected yet (see README) — share it with{" "}
            {fullName} directly.
          </p>
        </div>
        <Button onClick={() => router.push("/super-admin")}>
          Back to organizations
        </Button>
      </Card>
    );
  }

  return (
    <Card>
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <p className="rounded-lg bg-status-red-bg px-3 py-2 text-sm text-status-red">
            {error}
          </p>
        )}
        <div>
          <Label htmlFor="organizationName">Organization name</Label>
          <Input
            id="organizationName"
            required
            value={organizationName}
            onChange={(e) => setOrganizationName(e.target.value)}
          />
        </div>
        <hr className="border-border" />
        <p className="text-sm font-medium">First Org Admin</p>
        <div>
          <Label htmlFor="fullName">Full name</Label>
          <Input
            id="fullName"
            required
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
          />
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <Label htmlFor="username">Username</Label>
            <Input
              id="username"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
        </div>
        <Button type="submit" className="w-full" disabled={loading}>
          {loading ? "Creating…" : "Create organization"}
        </Button>
      </form>
    </Card>
  );
}
