"use client";

import { useState } from "react";
import { FileText } from "lucide-react";
import { useRouter } from "next/navigation";
import { bulkGeneratePayslips } from "@/lib/payroll/payslip-actions";
import { Button } from "@/components/ui/button";

/**
 * FR-PAY-03 (admin side) — the "generate the whole org's payslips for
 * this period in one action" button on /admin/payroll, next to the
 * existing CSV export. Reports a summary rather than a file, since
 * there's nothing to download here: bulkGeneratePayslips() stores each
 * PDF straight into Phase 9's document store; employees pull their own
 * copy from /me/payslip (or admin from the employee's document list).
 */
export function BulkGeneratePayslipsButton({ period }: { period: string }) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [summary, setSummary] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleClick() {
    setLoading(true);
    setError(null);
    setSummary(null);
    const result = await bulkGeneratePayslips(period);
    setLoading(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    const { generated, skipped, failed } = result.data;
    setSummary(
      `${generated} generated, ${skipped} already existed${failed > 0 ? `, ${failed} failed` : ""}.`,
    );
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-1 sm:items-end">
      <Button type="button" variant="secondary" loading={loading} onClick={handleClick}>
        <FileText size={14} />
        Generate payslips
      </Button>
      {summary && <p className="text-xs text-muted">{summary}</p>}
      {error && <p className="text-xs text-status-red">{error}</p>}
    </div>
  );
}
