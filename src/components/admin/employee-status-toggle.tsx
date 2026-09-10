"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setEmployeeStatus } from "@/lib/auth/actions";
import { Button } from "@/components/ui/button";
import type { RowStatus } from "@/lib/types/database.types";

export function EmployeeStatusToggle({
  employeeId,
  status,
  isSelf,
}: {
  employeeId: string;
  status: RowStatus;
  isSelf: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  if (isSelf) return null;

  function handleToggle() {
    setError(null);
    const nextStatus: RowStatus = status === "active" ? "inactive" : "active";
    startTransition(async () => {
      const result = await setEmployeeStatus(employeeId, nextStatus);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        variant={status === "active" ? "secondary" : "primary"}
        size="md"
        onClick={handleToggle}
        disabled={isPending}
      >
        {status === "active" ? "Deactivate" : "Reactivate"}
      </Button>
      {error && <p className="text-xs text-status-red">{error}</p>}
    </div>
  );
}
