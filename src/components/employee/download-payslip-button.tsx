"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import { getOrCreateMyPayslipUrl } from "@/lib/payroll/payslip-actions";
import { Button } from "@/components/ui/button";

/**
 * FR-PAY-03 — the download button on the employee's own /me/payslip
 * page. Same "server action resolves a signed URL, open it in a new
 * tab" pattern as EmployeeDocumentsList's handleDownload (Phase 9);
 * the difference here is the server action generates the PDF on first
 * request instead of assuming it already exists.
 */
export function DownloadPayslipButton({ period, hasSalary }: { period: string; hasSalary: boolean }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleClick() {
    setLoading(true);
    setError(null);
    const result = await getOrCreateMyPayslipUrl(period);
    setLoading(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    window.open(result.data.url, "_blank", "noopener,noreferrer");
  }

  if (!hasSalary) return null;

  return (
    <div className="space-y-1.5">
      <Button type="button" variant="secondary" loading={loading} onClick={handleClick}>
        <Download size={16} />
        Download PDF
      </Button>
      {error && <p className="text-xs text-status-red">{error}</p>}
    </div>
  );
}
