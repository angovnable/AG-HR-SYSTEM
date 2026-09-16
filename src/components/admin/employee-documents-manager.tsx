"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Download, Trash2, Upload } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import {
  deleteEmployeeDocument,
  getEmployeeDocumentUrl,
  recordEmployeeDocument,
} from "@/lib/documents/actions";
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

const UPLOADABLE_TYPES = Object.keys(DOCUMENT_TYPE_LABEL) as DocumentType[];

/**
 * FR-DOC-01/02/03. Used on the admin employee detail page — an Admin can
 * upload against any employee, including the hr_admin/org_admin-only
 * warning_letter type. The file itself uploads client-side straight to
 * the employee-documents Storage bucket (storage RLS enforces the path
 * convention), then recordEmployeeDocument() just records the resulting
 * path — same split as image attachments in messaging.
 */
export function EmployeeDocumentsManager({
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

  const [documentType, setDocumentType] = useState<DocumentType>("id_passport");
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

  async function handleDelete(doc: EmployeeDocument) {
    setBusyId(doc.id);
    const result = await deleteEmployeeDocument(doc.id, doc.file_path);
    setBusyId(null);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    router.refresh();
  }

  return (
    <Card className="space-y-3">
      <p className="text-sm font-medium">Documents</p>

      {error && <p className="text-xs text-status-red">{error}</p>}

      <div className="space-y-2">
        {documents.map((doc) => (
          <div
            key={doc.id}
            className="flex items-center justify-between gap-3 border-t border-border pt-2 first:border-0 first:pt-0"
          >
            <div className="min-w-0">
              <p className="text-sm font-medium">{DOCUMENT_TYPE_LABEL[doc.document_type]}</p>
              <p className="text-xs text-muted">
                Uploaded {new Date(doc.uploaded_at).toLocaleDateString()}
                {doc.expiry_date && ` · Expires ${doc.expiry_date}`}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => handleDownload(doc)}
                disabled={busyId === doc.id}
                aria-label="Download"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-foreground/70 hover:bg-background disabled:opacity-50"
              >
                <Download size={16} />
              </button>
              <button
                type="button"
                onClick={() => handleDelete(doc)}
                disabled={busyId === doc.id}
                aria-label="Delete"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-status-red hover:bg-status-red-bg disabled:opacity-50"
              >
                <Trash2 size={16} />
              </button>
            </div>
          </div>
        ))}
        {documents.length === 0 && (
          <p className="text-sm text-muted">No documents uploaded yet.</p>
        )}
      </div>

      <div className="flex flex-col gap-3 border-t border-border pt-3 sm:flex-row sm:items-end">
        <input ref={fileInputRef} type="file" className="hidden" onChange={handleUpload} />
        <div className="flex-1">
          <Label htmlFor="docType">Document type</Label>
          <select
            id="docType"
            value={documentType}
            onChange={(e) => setDocumentType(e.target.value as DocumentType)}
            className="h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary"
          >
            {UPLOADABLE_TYPES.map((type) => (
              <option key={type} value={type}>
                {DOCUMENT_TYPE_LABEL[type]}
              </option>
            ))}
          </select>
        </div>
        <div className="flex-1">
          <Label htmlFor="docExpiry">Expiry date (optional)</Label>
          <Input
            id="docExpiry"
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
  );
}
