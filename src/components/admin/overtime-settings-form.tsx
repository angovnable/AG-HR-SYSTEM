"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { updateOvertimeSettings } from "@/lib/overtime/actions";
import { validateOvertimeSettings } from "@/lib/overtime/calc";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { InfoTooltip } from "@/components/ui/info-tooltip";

/** FR-OTM-02 / FR-OTM-07: the one flat hourly rate and the daily ceiling on paid hours. */
export function OvertimeSettingsForm({
  initial,
}: {
  initial: { ratePerHour: number; maxHoursPerDay: number };
}) {
  const router = useRouter();
  const [rate, setRate] = useState(String(initial.ratePerHour));
  const [maxHours, setMaxHours] = useState(String(initial.maxHoursPerDay));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [loading, setLoading] = useState(false);

  const parsedRate = parseFloat(rate);
  const parsedMax = parseFloat(maxHours);
  const problem = validateOvertimeSettings({ ratePerHour: parsedRate, maxHoursPerDay: parsedMax });

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaved(false);
    if (problem) {
      setError(problem);
      return;
    }
    setLoading(true);
    const result = await updateOvertimeSettings({ ratePerHour: parsedRate, maxHoursPerDay: parsedMax });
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
        <p className="text-sm font-medium">Overtime pay</p>
        {error && <p className="rounded-lg bg-status-red-bg px-3 py-2 text-sm text-status-red">{error}</p>}
        {saved && <p className="rounded-lg bg-status-green-bg px-3 py-2 text-sm text-status-green">Saved.</p>}
        <div className="grid grid-cols-2 gap-4">
          <div>
            <div className="mb-1.5 flex items-center gap-1.5">
              <Label className="mb-0" htmlFor="otRate">Rate per hour (KES)</Label>
              <InfoTooltip text="One flat rate for everyone. Pay is minutes worked past the overtime start time × rate ÷ 60, rounded to the nearest shilling. 0 switches overtime off: nobody is flagged and nothing is recorded." />
            </div>
            <Input
              id="otRate"
              type="number"
              min={0}
              step="0.01"
              required
              value={rate}
              onChange={(e) => setRate(e.target.value)}
            />
          </div>
          <div>
            <div className="mb-1.5 flex items-center gap-1.5">
              <Label className="mb-0" htmlFor="otMax">Daily maximum (hours)</Label>
              <InfoTooltip text="The most overtime hours paid for one person on one day. It also limits the damage of a forgotten clock-out: a record still open after this long is flagged and can only be approved with the real end time." />
            </div>
            <Input
              id="otMax"
              type="number"
              min={0.5}
              max={12}
              step="0.5"
              required
              value={maxHours}
              onChange={(e) => setMaxHours(e.target.value)}
            />
          </div>
        </div>
        <p className="text-xs text-muted">
          {parsedRate > 0
            ? "Overtime is on. Set each site's overtime start time on Work Locations — a site without one has no overtime."
            : "Overtime is off. Set a rate above 0 and a start time on each site to switch it on."}
        </p>
        <Button type="submit" loading={loading}>
          Save overtime settings
        </Button>
      </form>
    </Card>
  );
}
