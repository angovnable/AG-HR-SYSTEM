"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { updateEmployeeSalary } from "@/lib/payroll/actions";

export function EmployeeSalaryInput({
  employeeId,
  currentSalary,
}: {
  employeeId: string;
  currentSalary: number | null;
}) {
  const router = useRouter();
  const [value, setValue] = useState(currentSalary != null ? String(currentSalary) : "");
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function handleBlur() {
    const parsed = parseFloat(value);
    if (!Number.isFinite(parsed) || parsed === currentSalary) return;

    setError(null);
    startTransition(async () => {
      const result = await updateEmployeeSalary(employeeId, parsed);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      router.refresh();
    });
  }

  return (
    <div>
      <div className="flex items-center gap-1">
        <span className="text-xs text-muted">KES</span>
        <input
          type="number"
          min={0}
          step="0.01"
          value={value}
          disabled={isPending}
          onChange={(e) => setValue(e.target.value)}
          onBlur={handleBlur}
          placeholder="Not set"
          className="h-8 w-24 rounded-lg border border-border bg-surface px-2 text-xs outline-none focus:border-primary"
        />
      </div>
      {error && <p className="text-xs text-status-red">{error}</p>}
    </div>
  );
}
