"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { completeProfile } from "@/lib/auth/actions";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

export function CompleteProfileForm() {
  const router = useRouter();
  const [phone, setPhone] = useState("");
  const [nextOfKinName, setNextOfKinName] = useState("");
  const [nextOfKinPhone, setNextOfKinPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const result = await completeProfile({
      phone,
      nextOfKinName,
      nextOfKinPhone,
    });

    if (!result.ok) {
      setError(result.error);
      setLoading(false);
      return;
    }

    router.replace("/me");
    router.refresh();
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {error && (
        <p className="rounded-lg bg-status-red-bg px-3 py-2 text-sm text-status-red">
          {error}
        </p>
      )}
      <div>
        <Label htmlFor="phone">Phone number</Label>
        <Input
          id="phone"
          type="tel"
          required
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
        />
      </div>
      <div>
        <Label htmlFor="nok-name">Next of kin name</Label>
        <Input
          id="nok-name"
          required
          value={nextOfKinName}
          onChange={(e) => setNextOfKinName(e.target.value)}
        />
      </div>
      <div>
        <Label htmlFor="nok-phone">Next of kin phone</Label>
        <Input
          id="nok-phone"
          type="tel"
          required
          value={nextOfKinPhone}
          onChange={(e) => setNextOfKinPhone(e.target.value)}
        />
      </div>
      {/* Profile photo upload deliberately deferred: needs a Supabase
          Storage bucket + policy decision (who can view whose photo)
          that hasn't been scoped yet. FR-AUTH-04's "other fields
          configured by Admin" is also deferred — no admin-configurable
          field builder exists yet; add fields here directly until one
          does. */}
      <Button type="submit" className="w-full" disabled={loading}>
        {loading ? "Saving…" : "Continue"}
      </Button>
    </form>
  );
}
