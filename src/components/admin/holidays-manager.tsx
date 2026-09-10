"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { createPublicHoliday, deletePublicHoliday } from "@/lib/reports/actions";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";

export function HolidaysManager({
  holidays,
}: {
  holidays: { id: string; name: string; holiday_date: string }[];
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [date, setDate] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const result = await createPublicHoliday({ name, date });

    setLoading(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setName("");
    setDate("");
    router.refresh();
  }

  async function handleDelete(id: string) {
    setDeletingId(id);
    await deletePublicHoliday(id);
    setDeletingId(null);
    router.refresh();
  }

  const sorted = [...holidays].sort((a, b) => a.holiday_date.localeCompare(b.holiday_date));

  return (
    <Card className="space-y-3">
      <div>
        <p className="text-sm font-medium">Public holidays &amp; rest days</p>
        <p className="text-xs text-muted">
          Excluded from lateness and absence calculations at day-close.
        </p>
      </div>
      <div className="space-y-1">
        {sorted.map((h) => (
          <div key={h.id} className="flex items-center justify-between text-sm">
            <span>{h.name}</span>
            <div className="flex items-center gap-3">
              <span className="text-muted">
                {new Date(h.holiday_date + "T00:00:00Z").toLocaleDateString(undefined, {
                  timeZone: "UTC",
                  weekday: "short",
                  month: "short",
                  day: "numeric",
                  year: "numeric",
                })}
              </span>
              <button
                type="button"
                onClick={() => handleDelete(h.id)}
                disabled={deletingId === h.id}
                className="text-muted hover:text-status-red disabled:opacity-50"
                aria-label={`Remove ${h.name}`}
              >
                <Trash2 size={14} />
              </button>
            </div>
          </div>
        ))}
        {sorted.length === 0 && <p className="text-sm text-muted">No holidays configured yet.</p>}
      </div>
      <form onSubmit={handleSubmit} className="flex items-end gap-2 border-t border-border pt-3">
        {error && <p className="text-xs text-status-red">{error}</p>}
        <div className="flex-1">
          <Label htmlFor="holidayName">New holiday</Label>
          <Input id="holidayName" value={name} onChange={(e) => setName(e.target.value)} required />
        </div>
        <div className="w-40">
          <Label htmlFor="holidayDate">Date</Label>
          <Input
            id="holidayDate"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            required
          />
        </div>
        <Button type="submit" disabled={loading}>
          {loading ? "Adding…" : "Add"}
        </Button>
      </form>
    </Card>
  );
}
