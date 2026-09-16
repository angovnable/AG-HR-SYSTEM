"use client";

import { useState } from "react";
import Link from "next/link";
import { Download } from "lucide-react";
import { getEmployeeDocumentUrl } from "@/lib/documents/actions";
import { Card } from "@/components/ui/card";
import { DOCUMENT_TYPE_LABEL, type DocumentType } from "@/lib/types/enums";

type ExpiringDocument = {
  id: string;
  full_name: string;
  document_type: DocumentType;
  file_path: string;
  expiry_date: string;
};

type ExpiringContract = {
  id: string;
  full_name: string;
  contract_end_date: string;
};

function daysUntil(dateStr: string): number {
  const target = new Date(dateStr + "T00:00:00");
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((target.getTime() - today.getTime()) / 86_400_000);
}

function DaysBadge({ dateStr }: { dateStr: string }) {
  const days = daysUntil(dateStr);
  const tone = days <= 7 ? "text-status-red" : days <= 14 ? "text-status-amber" : "text-muted";
  return (
    <span className={"text-xs font-medium " + tone}>
      {days <= 0 ? "Expires today" : `${days} day${days === 1 ? "" : "s"} left`}
    </span>
  );
}

export function ExpiringDocumentsView({
  documents,
  contracts,
  windowDays,
}: {
  documents: ExpiringDocument[];
  contracts: ExpiringContract[];
  windowDays: number;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleDownload(doc: ExpiringDocument) {
    setBusyId(doc.id);
    const result = await getEmployeeDocumentUrl(doc.file_path);
    setBusyId(null);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    window.open(result.data.url, "_blank", "noopener,noreferrer");
  }

  return (
    <div className="space-y-6">
      {error && <p className="text-sm text-status-red">{error}</p>}

      <div>
        <p className="mb-2 text-sm font-medium">
          Documents expiring within {windowDays} days
        </p>
        <div className="space-y-2">
          {documents.map((doc) => (
            <Card key={doc.id} className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-medium">{doc.full_name}</p>
                <p className="text-xs text-muted">
                  {DOCUMENT_TYPE_LABEL[doc.document_type]} · Expires {doc.expiry_date}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-3">
                <DaysBadge dateStr={doc.expiry_date} />
                <button
                  type="button"
                  onClick={() => handleDownload(doc)}
                  disabled={busyId === doc.id}
                  aria-label="Download"
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-foreground/70 hover:bg-background disabled:opacity-50"
                >
                  <Download size={16} />
                </button>
              </div>
            </Card>
          ))}
          {documents.length === 0 && (
            <Card className="text-center text-sm text-muted">
              No documents expiring in this window.
            </Card>
          )}
        </div>
      </div>

      <div>
        <p className="mb-2 text-sm font-medium">
          Contracts expiring within {windowDays} days
        </p>
        <div className="space-y-2">
          {contracts.map((c) => (
            <Link key={c.id} href={`/admin/employees/${c.id}`}>
              <Card className="flex items-center justify-between gap-3 hover:bg-background">
                <div className="min-w-0">
                  <p className="text-sm font-medium">{c.full_name}</p>
                  <p className="text-xs text-muted">Contract ends {c.contract_end_date}</p>
                </div>
                <DaysBadge dateStr={c.contract_end_date} />
              </Card>
            </Link>
          ))}
          {contracts.length === 0 && (
            <Card className="text-center text-sm text-muted">
              No contracts expiring in this window.
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
