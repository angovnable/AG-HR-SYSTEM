"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { submitLeaveRequest } from "@/lib/leave/actions";
import { countWorkingDaysInRange } from "@/lib/leave/working-days";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";

export function LeaveRequestForm({
  leaveTypes,
  workingDaysOfWeek,
}: {
  leaveTypes: { id: string; name: string }[];
  workingDaysOfWeek: number[];
}) {
  const router = useRouter();
  const [leaveTypeId, setLeaveTypeId] = useState(leaveTypes[0]?.id ?? "");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const previewDays =
    startDate && endDate && endDate >= startDate
      ? countWorkingDaysInRange(startDate, endDate, workingDaysOfWeek)
      : null;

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
            {previewDays} working day{previewDays === 1 ? "" : "s"} in this range.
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
        <Button type="submit" className="w-full" disabled={loading || !leaveTypeId}>
          {loading ? "Submitting…" : "Submit request"}
        </Button>
      </form>
    </Card>
  );
}
