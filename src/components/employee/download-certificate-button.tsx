"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import { getEmployeeDocumentUrl } from "@/lib/documents/actions";

/**
 * FR-TRN-05/06 — used on /me/training. Same "server action resolves a
 * signed URL, open it in a new tab" pattern as EmployeeDocumentsList's
 * handleDownload (Phase 9) — the certificate is just another
 * employee_documents row under the hood (document_type =
 * 'training_certificate'), so it reuses that same resolver directly
 * rather than a training-specific duplicate.
 */
export function DownloadCertificateButton({ filePath }: { filePath: string }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleClick() {
    setLoading(true);
    setError(null);
    const result = await getEmployeeDocumentUrl(filePath);
    setLoading(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    window.open(result.data.url, "_blank", "noopener,noreferrer");
  }

  return (
    <div className="space-y-1">
      <button
        type="button"
        onClick={handleClick}
        disabled={loading}
        className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline disabled:opacity-50"
      >
        <Download className="h-3.5 w-3.5" />
        {loading ? "Loading…" : "Certificate"}
      </button>
      {error && <p className="text-xs text-status-red">{error}</p>}
    </div>
  );
}
