"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { recordNightShiftForEmployee } from "@/lib/night-shifts/actions";
import { validateShiftDate } from "@/lib/night-shifts/calc";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";

/** FR-NSH-04: an admin records an agreed night shift on an employee's behalf (e.g. agreed by phone). */
export function RecordNightShiftForm({
  employees,
  today,
}: {
  employees: { id: string; name: string }[];
  /** YYYY-MM-DD in Africa/Nairobi, from the server. */
  today: string;
}) {
  const router = useRouter();
  const [employeeId, setEmployeeId] = useState("");
  const [shiftDate, setShiftDate] = useState(today);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaved(false);
    const problem = employeeId ? validateShiftDate(shiftDate, today, false) : "Choose an employee.";
    if (problem) {
      setError(problem);
      return;
    }
    setLoading(true);
    const result = await recordNightShiftForEmployee({ employeeId, shiftDate, note });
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
        <p className="text-sm font-medium">Record a night shift for an employee</p>
        {error && <p className="rounded-lg bg-status-red-bg px-3 py-2 text-sm text-status-red">{error}</p>}
        {saved && <p className="rounded-lg bg-status-green-bg px-3 py-2 text-sm text-status-green">Recorded. The employee has been told.</p>}
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <Label htmlFor="nsEmployee">Employee</Label>
            <select
              id="nsEmployee"
              value={employeeId}
              onChange={(e) => setEmployeeId(e.target.value)}
              className="h-10 w-full rounded-lg border border-border bg-surface px-2 text-sm outline-none focus:border-primary"
            >
              <option value="">Choose…</option>
              {employees.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <Label htmlFor="nsDate">Shift starts on</Label>
            <Input id="nsDate" type="date" required value={shiftDate} onChange={(e) => setShiftDate(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="nsNote">Note (optional)</Label>
            <Input id="nsNote" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} />
          </div>
        </div>
        <Button type="submit" loading={loading}>
          Record night shift
        </Button>
      </form>
    </Card>
  );
}
