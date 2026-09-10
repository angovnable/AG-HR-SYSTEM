"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { cancelLeaveRequest } from "@/lib/leave/actions";

export function CancelLeaveButton({ requestId }: { requestId: string }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  function handleCancel() {
    startTransition(async () => {
      await cancelLeaveRequest(requestId);
      router.refresh();
    });
  }

  return (
    <button
      onClick={handleCancel}
      disabled={isPending}
      className="text-xs font-medium text-status-red underline"
    >
      {isPending ? "Cancelling…" : "Cancel"}
    </button>
  );
}
