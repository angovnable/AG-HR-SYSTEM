"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Download, Upload } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { getEmployeeDocumentUrl, recordEmployeeDocument } from "@/lib/documents/actions";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { DOCUMENT_TYPE_LABEL, type DocumentType } from "@/lib/types/enums";

type EmployeeDocument = {
  id: string;
  document_type: DocumentType;
  file_path: string;
  expiry_date: string | null;
  uploaded_at: string;
};

// warning_letter is hr_admin/org_admin-only even to view — RLS already
// keeps it out of the list this component receives, and out of the
// self-upload option here too (see recordEmployeeDocument's own check).
const SELF_UPLOADABLE_TYPES = (Object.keys(DOCUMENT_TYPE_LABEL) as DocumentType[]).filter(
  (type) => type !== "warning_letter",
);

export function EmployeeDocumentsList({
  employeeId,
  organizationId,
  documents,
}: {
  employeeId: string;
  organizationId: string;
  documents: EmployeeDocument[];
}) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [documentType, setDocumentType] = useState<DocumentType>(SELF_UPLOADABLE_TYPES[0]);
  const [expiryDate, setExpiryDate] = useState("");
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setUploading(true);
    setError(null);

    const supabase = createClient();
    const path = `${organizationId}/${employeeId}/${documentType}/${Date.now()}-${file.name}`;
    const { error: uploadError } = await supabase.storage
      .from("employee-documents")
      .upload(path, file);

    if (uploadError) {
      setUploading(false);
      setError("Couldn't upload the file. Please try again.");
      return;
    }

    const result = await recordEmployeeDocument({
      employeeId,
      documentType,
      filePath: path,
      expiryDate: expiryDate || null,
    });

    setUploading(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setExpiryDate("");
    router.refresh();
  }

  async function handleDownload(doc: EmployeeDocument) {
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
    <div className="space-y-4">
      {error && <p className="text-sm text-status-red">{error}</p>}

      <div className="space-y-2">
        {documents.map((doc) => (
          <Card key={doc.id} className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-medium">{DOCUMENT_TYPE_LABEL[doc.document_type]}</p>
              <p className="text-xs text-muted">
                Uploaded {new Date(doc.uploaded_at).toLocaleDateString()}
                {doc.expiry_date && ` · Expires ${doc.expiry_date}`}
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleDownload(doc)}
              disabled={busyId === doc.id}
              aria-label="Download"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-foreground/70 hover:bg-background disabled:opacity-50"
            >
              <Download size={16} />
            </button>
          </Card>
        ))}
        {documents.length === 0 && (
          <Card className="text-center text-sm text-muted">No documents yet.</Card>
        )}
      </div>

      <Card className="space-y-3">
        <p className="text-sm font-medium">Upload a document</p>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <input ref={fileInputRef} type="file" className="hidden" onChange={handleUpload} />
          <div className="flex-1">
            <Label htmlFor="selfDocType">Document type</Label>
            <select
              id="selfDocType"
              value={documentType}
              onChange={(e) => setDocumentType(e.target.value as DocumentType)}
              className="h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary"
            >
              {SELF_UPLOADABLE_TYPES.map((type) => (
                <option key={type} value={type}>
                  {DOCUMENT_TYPE_LABEL[type]}
                </option>
              ))}
            </select>
          </div>
          <div className="flex-1">
            <Label htmlFor="selfDocExpiry">Expiry date (optional)</Label>
            <Input
              id="selfDocExpiry"
              type="date"
              value={expiryDate}
              onChange={(e) => setExpiryDate(e.target.value)}
            />
          </div>
          <Button
            type="button"
            loading={uploading}
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={16} />
            Upload
          </Button>
        </div>
      </Card>
    </div>
  );
}
