"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { applyForNightShift } from "@/lib/night-shifts/actions";
import { addDays, validateShiftDate, NIGHT_SHIFT_MAX_DAYS_AHEAD } from "@/lib/night-shifts/calc";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";

/** FR-NSH-04: the employee applies for a night shift they have agreed with the admin. */
export function ApplyNightShiftForm({ today, amount }: { today: string; amount: number }) {
  const router = useRouter();
  const [shiftDate, setShiftDate] = useState(today);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaved(false);
    const problem = validateShiftDate(shiftDate, today, true);
    if (problem) {
      setError(problem);
      return;
    }
    setLoading(true);
    const result = await applyForNightShift({ shiftDate, note });
    setLoading(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setSaved(true);
    setNote("");
    router.refresh();
  }

  return (
    <Card>
      <form onSubmit={handleSubmit} className="space-y-3">
        <p className="text-sm font-medium">Apply for a night shift</p>
        <p className="text-xs text-muted">
          Only apply for a shift you have already agreed with your administrator. Once it has been worked and approved,
          KES {amount.toLocaleString()} is added to that month&apos;s pay. The day after is your rest day.
        </p>
        {error && <p className="rounded-lg bg-status-red-bg px-3 py-2 text-sm text-status-red">{error}</p>}
        {saved && (
          <p className="rounded-lg bg-status-green-bg px-3 py-2 text-sm text-status-green">
            Sent. Your administrator has been told.
          </p>
        )}
        <div>
          <Label htmlFor="nsDate">The night starts on</Label>
          <Input
            id="nsDate"
            type="date"
            required
            min={today}
            max={addDays(today, NIGHT_SHIFT_MAX_DAYS_AHEAD)}
            value={shiftDate}
            onChange={(e) => setShiftDate(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="nsNote">Note (optional)</Label>
          <Input id="nsNote" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} />
        </div>
        <Button type="submit" loading={loading}>
          Apply
        </Button>
      </form>
    </Card>
  );
}
