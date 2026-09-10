"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { overrideAttendanceDay } from "@/lib/attendance/actions";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";

export function AttendanceOverrideForm({
  employeeId,
  employeeName,
}: {
  employeeId: string;
  employeeName: string;
}) {
  const router = useRouter();
  const [workDate, setWorkDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [status, setStatus] = useState<"on_time" | "late" | "absent">("on_time");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const result = await overrideAttendanceDay({ employeeId, workDate, status, reason });

    setLoading(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setDone(true);
    router.refresh();
  }

  if (done) {
    return (
      <Card className="space-y-3">
        <p className="text-sm font-medium text-status-green">
          Attendance record updated for {employeeName} on {workDate}.
        </p>
        <Button onClick={() => setDone(false)}>Make another change</Button>
      </Card>
    );
  }

  return (
    <Card>
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <p className="rounded-lg bg-status-red-bg px-3 py-2 text-sm text-status-red">
            {error}
          </p>
        )}
        <div>
          <Label htmlFor="workDate">Date</Label>
          <Input
            id="workDate"
            type="date"
            required
            value={workDate}
            onChange={(e) => setWorkDate(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="status">Status</Label>
          <select
            id="status"
            value={status}
            onChange={(e) => setStatus(e.target.value as typeof status)}
            className="h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary"
          >
            <option value="on_time">On time</option>
            <option value="late">Late</option>
            <option value="absent">Absent</option>
          </select>
        </div>
        <div>
          <Label htmlFor="reason">Reason (required)</Label>
          <textarea
            id="reason"
            required
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. GPS failed on-site — confirmed present by supervisor call"
            className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm outline-none placeholder:text-muted focus:border-primary"
          />
          <p className="mt-1 text-xs text-muted">
            Logged to the audit trail with your name and this reason.
          </p>
        </div>
        <Button type="submit" className="w-full" disabled={loading}>
          {loading ? "Saving…" : "Save override"}
        </Button>
      </form>
    </Card>
  );
}
