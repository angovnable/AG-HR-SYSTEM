"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { updateOrganizationSettings } from "@/lib/payroll/actions";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { InfoTooltip } from "@/components/ui/info-tooltip";
import { describeLatenessRule, validateLatenessSettings } from "@/lib/payroll/lateness-settings";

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
    lateFirstBlockMinutes: number;
    lateFirstBlockAmountKes: number;
    workingDaysPerMonth: number;
    workingDaysOfWeek: number[];
    documentExpiryAlertDays: number;
    inactivityTimeoutMinutes: number;
  };
}) {
  const router = useRouter();
  const [blockMinutes, setBlockMinutes] = useState(String(initial.lateFirstBlockMinutes));
  const [blockAmount, setBlockAmount] = useState(String(initial.lateFirstBlockAmountKes));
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

    const lateError = validateLatenessSettings({
      blockMinutes: parseInt(blockMinutes, 10),
      blockAmountKes: parseFloat(blockAmount),
    });
    if (lateError) {
      setError(lateError);
      return;
    }
    setLoading(true);

    const result = await updateOrganizationSettings({
      lateFirstBlockMinutes: parseInt(blockMinutes, 10),
      lateFirstBlockAmountKes: parseFloat(blockAmount),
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
        <div className="space-y-3 rounded-lg border border-border p-3">
          <p className="text-sm font-medium">Late arrival deduction</p>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <div className="mb-1.5 flex items-center gap-1.5">
                <Label className="mb-0" htmlFor="blockMinutes">First block (minutes)</Label>
                <InfoTooltip text="Anyone past the grace period but within this many minutes of the official start time pays the flat first-block amount. After it, each minute late is charged at the derived per-minute rate." />
              </div>
              <Input
                id="blockMinutes"
                type="number"
                min={1}
                max={480}
                step={1}
                required
                value={blockMinutes}
                onChange={(e) => setBlockMinutes(e.target.value)}
              />
            </div>
            <div>
              <div className="mb-1.5 flex items-center gap-1.5">
                <Label className="mb-0" htmlFor="blockAmount">First block amount (KES)</Label>
                <InfoTooltip text="The flat deduction for the first block. The per-minute rate after it is this amount divided by the block length, so there is only one figure to keep right." />
              </div>
              <Input
                id="blockAmount"
                type="number"
                min={0}
                step="0.01"
                required
                value={blockAmount}
                onChange={(e) => setBlockAmount(e.target.value)}
              />
            </div>
          </div>
          <p className="text-xs text-muted">
            {validateLatenessSettings({
              blockMinutes: parseInt(blockMinutes, 10),
              blockAmountKes: parseFloat(blockAmount),
            }) === null
              ? `Per-minute rate (calculated, not editable): ${describeLatenessRule(
                  parseInt(blockMinutes, 10),
                  parseFloat(blockAmount),
                )}`
              : "Enter a valid block length and amount to see the per-minute rate."}
          </p>
          <p className="text-xs text-muted">
            Lateness is counted from the official start time; the grace period (set per work location) only decides
            whether the day counts as late. If the deduction would be more than half of a day&apos;s pay, the day is
            charged as a full absent day instead.
          </p>
        </div>
        <div className="grid grid-cols-2 gap-4">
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
