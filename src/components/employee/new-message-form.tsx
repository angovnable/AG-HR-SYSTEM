"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/input";
import { getOrCreateDirectConversation } from "@/lib/messaging/actions";

export function NewMessageForm({ admins }: { admins: { id: string; full_name: string; job_title: string | null }[] }) {
  const router = useRouter();
  const [adminId, setAdminId] = useState(admins[0]?.id ?? "");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!adminId) return;
    setLoading(true);
    setError(null);
    const result = await getOrCreateDirectConversation(adminId);
    setLoading(false);
    if (!result.ok) return setError(result.error);
    router.push(`/me/messages/${result.data.conversationId}`);
  }

  if (admins.length === 0) {
    return <Card className="text-sm text-muted">No Admin is set up to message yet.</Card>;
  }

  return (
    <Card className="space-y-3">
      <form onSubmit={handleSubmit} className="space-y-3">
        {error && <p className="text-sm text-status-red">{error}</p>}
        <div>
          <Label htmlFor="admin">Send to</Label>
          <select
            id="admin"
            value={adminId}
            onChange={(e) => setAdminId(e.target.value)}
            className="h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary"
          >
            {admins.map((a) => (
              <option key={a.id} value={a.id}>
                {a.full_name}
                {a.job_title ? ` — ${a.job_title}` : ""}
              </option>
            ))}
          </select>
        </div>
        <Button type="submit" disabled={loading} className="w-full">
          {loading ? "Starting…" : "Start conversation"}
        </Button>
      </form>
    </Card>
  );
}
