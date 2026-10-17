"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { updateNightShiftSettings } from "@/lib/night-shifts/actions";
import { validateNightShiftSettings } from "@/lib/night-shifts/calc";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { InfoTooltip } from "@/components/ui/info-tooltip";

/** FR-NSH-02: the one flat amount per approved night shift, plus the time an evening clock-in counts as the night. */
export function NightShiftSettingsForm({ initial }: { initial: { amount: number; windowStart: string } }) {
  const router = useRouter();
  const [amount, setAmount] = useState(String(initial.amount));
  const [windowStart, setWindowStart] = useState(initial.windowStart);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [loading, setLoading] = useState(false);

  const parsed = parseFloat(amount);
  const problem = validateNightShiftSettings({ amount: parsed, windowStart });

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaved(false);
    if (problem) {
      setError(problem);
      return;
    }
    setLoading(true);
    const result = await updateNightShiftSettings({ amount: parsed, windowStart });
    setLoading(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setSaved(true);
    router.refresh();
  }

  return (
    <Card>
      <form onSubmit={handleSubmit} className="space-y-3">
        <p className="text-sm font-medium">Night-shift pay</p>
        {error && <p className="rounded-lg bg-status-red-bg px-3 py-2 text-sm text-status-red">{error}</p>}
        {saved && <p className="rounded-lg bg-status-green-bg px-3 py-2 text-sm text-status-green">Saved.</p>}
        <div className="grid grid-cols-2 gap-4">
          <div>
            <div className="mb-1.5 flex items-center gap-1.5">
              <Label className="mb-0" htmlFor="nsAmount">Amount per night shift (KES)</Label>
              <InfoTooltip text="One flat amount for everyone, paid for each approved night shift regardless of the hours worked. The amount in force when you approve is the one paid. 0 switches night shifts off: nobody can apply." />
            </div>
            <Input
              id="nsAmount"
              type="number"
              min={0}
              step="0.01"
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </div>
          <div>
            <div className="mb-1.5 flex items-center gap-1.5">
              <Label className="mb-0" htmlFor="nsWindow">Night begins at</Label>
              <InfoTooltip text="On a day with a night shift, an employee's first clock-in at or after this time belongs to the night shift (never late, no attendance row). An earlier clock-in is the ordinary day shift. Must be 12:00 or later." />
            </div>
            <Input
              id="nsWindow"
              type="time"
              required
              value={windowStart}
              onChange={(e) => setWindowStart(e.target.value)}
            />
          </div>
        </div>
        <p className="text-xs text-muted">
          {parsed > 0
            ? "Night shifts are on: employees can apply, and you approve each one after it has been worked."
            : "Night shifts are off. Set an amount above 0 to let employees apply."}
        </p>
        <Button type="submit" loading={loading}>
          Save night-shift settings
        </Button>
      </form>
    </Card>
  );
}
