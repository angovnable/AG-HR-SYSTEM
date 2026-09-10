"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { assignEmployeeLocation } from "@/lib/attendance/actions";

export function EmployeeLocationSelect({
  employeeId,
  currentLocationId,
  workLocations,
}: {
  employeeId: string;
  currentLocationId: string | null;
  workLocations: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  function handleChange(e: React.ChangeEvent<HTMLSelectElement>) {
    const value = e.target.value || null;
    startTransition(async () => {
      await assignEmployeeLocation(employeeId, value);
      router.refresh();
    });
  }

  return (
    <select
      value={currentLocationId ?? ""}
      onChange={handleChange}
      disabled={isPending}
      className="h-8 rounded-lg border border-border bg-surface px-2 text-xs outline-none focus:border-primary"
    >
      <option value="">Not assigned</option>
      {workLocations.map((location) => (
        <option key={location.id} value={location.id}>
          {location.name}
        </option>
      ))}
    </select>
  );
}
