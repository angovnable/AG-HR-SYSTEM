"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { submitLeaveRequest } from "@/lib/leave/actions";
import { firstShortfall, formatDays, workingDaysByYear } from "@/lib/leave/balance";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";

/** Remaining days for one leave type in one calendar year (null = no limit). */
export type FormBalance = { leaveTypeId: string; year: number; remaining: number | null };

/**
 * Phase 25: the form shows what the request will use and blocks an over-limit
 * submission early, for usability only. The database trigger on leave_requests
 * is the real guard and applies even if this form is bypassed.
 */
export function LeaveRequestForm({
  leaveTypes,
  workingDaysOfWeek,
  balances,
  closureDates = [],
}: {
  leaveTypes: { id: string; name: string }[];
  workingDaysOfWeek: number[];
  balances: FormBalance[];
  /** Phase 29: dates already charged to this employee as company-closure days (not counted again as leave). */
  closureDates?: string[];
}) {
  const router = useRouter();
  const [leaveTypeId, setLeaveTypeId] = useState(leaveTypes[0]?.id ?? "");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Working days per calendar year: a request spanning year-end is split
  // across both years, exactly as the database counts it.
  const needByYear = workingDaysByYear(startDate, endDate, workingDaysOfWeek, new Set(closureDates));
  const previewDays = needByYear.size > 0 ? [...needByYear.values()].reduce((a, b) => a + b, 0) : null;
  const remainingByYear = new Map<number, number | null>(
    balances.filter((b) => b.leaveTypeId === leaveTypeId).map((b) => [b.year, b.remaining]),
  );
  const shortfall = firstShortfall(needByYear, remainingByYear);
  const singleYearRemaining =
    needByYear.size === 1 ? remainingByYear.get([...needByYear.keys()][0]) : undefined;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const result = await submitLeaveRequest({ leaveTypeId, startDate, endDate, reason });

    setLoading(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setStartDate("");
    setEndDate("");
    setReason("");
    router.refresh();
  }

  return (
    <Card>
      <p className="mb-3 text-sm font-medium">Request leave</p>
      <form onSubmit={handleSubmit} className="space-y-3">
        {error && (
          <p className="rounded-lg bg-status-red-bg px-3 py-2 text-sm text-status-red">
            {error}
          </p>
        )}
        <div>
          <Label htmlFor="leaveType">Type</Label>
          <select
            id="leaveType"
            value={leaveTypeId}
            onChange={(e) => setLeaveTypeId(e.target.value)}
            className="h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary"
          >
            {leaveTypes.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="startDate">Start date</Label>
            <Input
              id="startDate"
              type="date"
              required
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="endDate">End date</Label>
            <Input
              id="endDate"
              type="date"
              required
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
            />
          </div>
        </div>
        {previewDays !== null && (
          <p className="text-xs text-muted">
            {formatDays(previewDays)} working day{previewDays === 1 ? "" : "s"} in this range
            {needByYear.size > 1 &&
              ` (${[...needByYear.entries()].map(([y, d]) => `${formatDays(d)} in ${y}`).join(", ")})`}
            .
            {!shortfall && typeof singleYearRemaining === "number" && (
              <> You&apos;d have {formatDays(singleYearRemaining - (previewDays ?? 0))} left after this.</>
            )}
          </p>
        )}
        {shortfall && (
          <p className="rounded-lg bg-status-red-bg px-3 py-2 text-sm text-status-red" role="alert">
            Not enough leave for {shortfall.year}: this needs {formatDays(shortfall.needed)} day
            {shortfall.needed === 1 ? "" : "s"} but only {formatDays(shortfall.remaining)} remain (pending requests
            count). Ask your administrator if you need more.
          </p>
        )}
        <div>
          <Label htmlFor="reason">Reason</Label>
          <textarea
            id="reason"
            required
            rows={2}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm outline-none placeholder:text-muted focus:border-primary"
          />
        </div>
        <Button type="submit" className="w-full" loading={loading} disabled={!leaveTypeId || shortfall !== null}>
          Submit request
        </Button>
      </form>
    </Card>
  );
}
