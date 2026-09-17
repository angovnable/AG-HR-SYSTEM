"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { updateOrganizationSettings } from "@/lib/payroll/actions";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { InfoTooltip } from "@/components/ui/info-tooltip";

const DAYS = [
  { value: 0, label: "Sun" },
  { value: 1, label: "Mon" },
  { value: 2, label: "Tue" },
  { value: 3, label: "Wed" },
  { value: 4, label: "Thu" },
  { value: 5, label: "Fri" },
  { value: 6, label: "Sat" },
];

export function OrganizationSettingsForm({
  initial,
}: {
  initial: {
    lateDeductionRateKesPerHour: number;
    workingDaysPerMonth: number;
    workingDaysOfWeek: number[];
    documentExpiryAlertDays: number;
    inactivityTimeoutMinutes: number;
  };
}) {
  const router = useRouter();
  const [rate, setRate] = useState(String(initial.lateDeductionRateKesPerHour));
  const [days, setDays] = useState(String(initial.workingDaysPerMonth));
  const [weekDays, setWeekDays] = useState<number[]>(initial.workingDaysOfWeek);
  const [expiryAlertDays, setExpiryAlertDays] = useState(String(initial.documentExpiryAlertDays));
  const [timeoutMinutes, setTimeoutMinutes] = useState(String(initial.inactivityTimeoutMinutes));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [loading, setLoading] = useState(false);

  function toggleDay(day: number) {
    setWeekDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort(),
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaved(false);
    setLoading(true);

    const result = await updateOrganizationSettings({
      lateDeductionRateKesPerHour: parseFloat(rate),
      workingDaysPerMonth: parseInt(days, 10),
      workingDaysOfWeek: weekDays,
      documentExpiryAlertDays: parseInt(expiryAlertDays, 10),
      inactivityTimeoutMinutes: parseInt(timeoutMinutes, 10),
    });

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
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <p className="rounded-lg bg-status-red-bg px-3 py-2 text-sm text-status-red">
            {error}
          </p>
        )}
        {saved && (
          <p className="rounded-lg bg-status-green-bg px-3 py-2 text-sm text-status-green">
            Saved.
          </p>
        )}
        <div className="grid grid-cols-2 gap-4">
          <div>
            <div className="mb-1.5 flex items-center gap-1.5">
              <Label className="mb-0" htmlFor="rate">Late deduction rate (KES/hour)</Label>
              <InfoTooltip text="Charged per hour an employee is late past their work location's grace period. E.g. 1.5 hours late at this rate deducts 1.5x the rate from that day's pay." />
            </div>
            <Input
              id="rate"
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
              <Label className="mb-0" htmlFor="days">Working days per month</Label>
              <InfoTooltip text="Used to convert base salary into a per-day rate for absence deductions — e.g. a salary divided by 22 working days gives the amount deducted for each day absent." />
            </div>
            <Input
              id="days"
              type="number"
              min={1}
              required
              value={days}
              onChange={(e) => setDays(e.target.value)}
            />
          </div>
        </div>
        <div>
          <Label>Working days of the week</Label>
          <div className="flex flex-wrap gap-2">
            {DAYS.map((d) => (
              <button
                type="button"
                key={d.value}
                onClick={() => toggleDay(d.value)}
                className={
                  "rounded-lg border px-3 py-1.5 text-sm font-medium " +
                  (weekDays.includes(d.value)
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-surface text-foreground")
                }
              >
                {d.label}
              </button>
            ))}
          </div>
          <p className="mt-1 text-xs text-muted">
            Used by the day-close job to decide which days count toward
            absence — it won&apos;t mark anyone absent on a day not
            selected here.
          </p>
        </div>
        <div>
          <div className="mb-1.5 flex items-center gap-1.5">
            <Label className="mb-0" htmlFor="expiryAlertDays">Document/contract expiry alert window (days)</Label>
            <InfoTooltip text="How far in advance to flag an expiring document or contract — on the Documents 'expiring soon' view and in the notification sent to the employee and to Admins." />
          </div>
          <Input
            id="expiryAlertDays"
            type="number"
            min={1}
            required
            className="max-w-[160px]"
            value={expiryAlertDays}
            onChange={(e) => setExpiryAlertDays(e.target.value)}
          />
        </div>
        <div>
          <div className="mb-1.5 flex items-center gap-1.5">
            <Label className="mb-0" htmlFor="timeoutMinutes">Inactivity timeout (minutes)</Label>
            <InfoTooltip text="Signs everyone out automatically after this many minutes with no activity in the app (mouse, keyboard, or touch). Applies to Admin, Employee, and Super Admin sessions alike. FR-AUTH-05." />
          </div>
          <Input
            id="timeoutMinutes"
            type="number"
            min={1}
            required
            className="max-w-[160px]"
            value={timeoutMinutes}
            onChange={(e) => setTimeoutMinutes(e.target.value)}
          />
        </div>
        <Button type="submit" loading={loading}>
          Save settings
        </Button>
      </form>
    </Card>
  );
}
