"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { acknowledgeReview } from "@/lib/performance/actions";
import { Button } from "@/components/ui/button";

export function AcknowledgeButton({ reviewId }: { reviewId: string }) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleClick() {
    setLoading(true);
    setError(null);
    const result = await acknowledgeReview(reviewId);
    setLoading(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    router.refresh();
  }

  return (
    <div className="space-y-2">
      {error && <p className="text-sm text-status-red">{error}</p>}
      <Button loading={loading} onClick={handleClick}>
        Acknowledge review
      </Button>
    </div>
  );
}
