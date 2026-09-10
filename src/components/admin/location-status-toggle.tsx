"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { setWorkLocationStatus } from "@/lib/attendance/actions";
import { Button } from "@/components/ui/button";
import type { RowStatus } from "@/lib/types/database.types";

export function LocationStatusToggle({
  locationId,
  status,
}: {
  locationId: string;
  status: RowStatus;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  function handleToggle() {
    const nextStatus: RowStatus = status === "active" ? "inactive" : "active";
    startTransition(async () => {
      await setWorkLocationStatus(locationId, nextStatus);
      router.refresh();
    });
  }

  return (
    <Button
      variant={status === "active" ? "secondary" : "primary"}
      onClick={handleToggle}
      disabled={isPending}
    >
      {status === "active" ? "Deactivate" : "Reactivate"}
    </Button>
  );
}
