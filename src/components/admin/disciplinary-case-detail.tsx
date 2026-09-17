"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FileText, Download, Upload, CheckCircle } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import {
  resolveDisciplinaryCase,
  recordCaseDocument,
  getDisciplinaryCaseDocumentUrl,
  updateCaseDescription,
} from "@/lib/disciplinary/actions";
import { CASE_TYPE_LABEL, type CaseType, type CaseStatus } from "@/lib/disciplinary/types";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/input";

type CaseDoc = {
  id: string;
  file_path: string;
  uploader_name: string;
  uploaded_at: string;
};

type CaseShape = {
  id: string;
  case_type: CaseType;
  status: CaseStatus;
  description: string;
  resolution: string | null;
  resolved_at: string | null;
};

export function DisciplinaryCaseDetail({
  kase,
  employeeName,
  resolverName,
  documents,
  organizationId,
}: {
  kase: CaseShape;
  employeeName: string;
  resolverName: string | null;
  documents: CaseDoc[];
  organizationId: string;
}) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);

  // Description edit
  const [editingDesc, setEditingDesc] = useState(false);
  const [descValue, setDescValue] = useState(kase.description);
  const [descLoading, setDescLoading] = useState(false);
  const [descError, setDescError] = useState<string | null>(null);

  // Resolve panel
  const [resolving, setResolving] = useState(false);
  const [resolution, setResolution] = useState("");
  const [resolveLoading, setResolveLoading] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);

  // Document upload
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // Download
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const isOpen = kase.status === "open";

  // ------------------------------------------------------------------
  // Description edit
  // ------------------------------------------------------------------
  async function handleSaveDesc() {
    setDescError(null);
    setDescLoading(true);
    const result = await updateCaseDescription({ caseId: kase.id, description: descValue });
    setDescLoading(false);
    if (!result.ok) {
      setDescError(result.error);
      return;
    }
    setEditingDesc(false);
    router.refresh();
  }

  // ------------------------------------------------------------------
  // Resolve
  // ------------------------------------------------------------------
  async function handleResolve(e: React.FormEvent) {
    e.preventDefault();
    setResolveError(null);
    setResolveLoading(true);
    const result = await resolveDisciplinaryCase({ caseId: kase.id, resolution });
    setResolveLoading(false);
    if (!result.ok) {
      setResolveError(result.error);
      return;
    }
    setResolving(false);
    router.refresh();
  }

  // ------------------------------------------------------------------
  // Document upload — client-side to Storage, then recordCaseDocument()
  // Same pattern as EmployeeDocumentsManager (employee-documents bucket).
  // Path: disciplinary/{organizationId}/{caseId}/{timestamp}-{filename}
  // ------------------------------------------------------------------
  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setUploadError(null);
    setUploading(true);

    const supabase = createClient();
    const path = `disciplinary/${organizationId}/${kase.id}/${Date.now()}-${file.name}`;

    const { error: uploadError } = await supabase.storage
      .from("employee-documents")
      .upload(path, file);

    if (uploadError) {
      setUploading(false);
      setUploadError("Upload failed. Please try again.");
      return;
    }

    const result = await recordCaseDocument({ caseId: kase.id, filePath: path });
    setUploading(false);

    if (!result.ok) {
      setUploadError(result.error);
      return;
    }
    router.refresh();
  }

  // ------------------------------------------------------------------
  // Download — signed URL
  // ------------------------------------------------------------------
  async function handleDownload(doc: CaseDoc) {
    setDownloadingId(doc.id);
    const result = await getDisciplinaryCaseDocumentUrl(doc.file_path);
    setDownloadingId(null);

    if (!result.ok) {
      alert("Could not generate download link. Please try again.");
      return;
    }
    window.open(result.data.url, "_blank", "noopener,noreferrer");
  }

  // ------------------------------------------------------------------
  // Helpers
  // ------------------------------------------------------------------
  function fileName(filePath: string) {
    const parts = filePath.split("/");
    const raw = parts[parts.length - 1] ?? filePath;
    // Strip the timestamp prefix added on upload (e.g. "1717000000000-contract.pdf")
    return raw.replace(/^\d+-/, "");
  }

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      {/* Left / main column */}
      <div className="space-y-6 lg:col-span-2">
        {/* Description */}
        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium">Description</p>
            {isOpen && !editingDesc && (
              <button
                onClick={() => setEditingDesc(true)}
                className="text-xs text-primary hover:underline"
              >
                Edit
              </button>
            )}
          </div>

          {editingDesc ? (
            <div className="space-y-3">
              {descError && <p className="text-xs text-status-red">{descError}</p>}
              <textarea
                value={descValue}
                onChange={(e) => setDescValue(e.target.value)}
                rows={5}
                className="block w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
              />
              <div className="flex gap-2">
                <Button size="md" loading={descLoading} onClick={handleSaveDesc}>
                  Save
                </Button>
                <Button
                  size="md"
                  variant="secondary"
                  onClick={() => {
                    setEditingDesc(false);
                    setDescValue(kase.description);
                    setDescError(null);
                  }}
                >
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <p className="whitespace-pre-wrap text-sm">{kase.description}</p>
          )}
        </Card>

        {/* Resolution (once resolved) */}
        {kase.status === "resolved" && kase.resolution && (
          <Card className="space-y-2 border-status-green-bg bg-status-green-bg/20">
            <div className="flex items-center gap-2 text-status-green">
              <CheckCircle className="h-4 w-4" />
              <p className="text-sm font-medium">Outcome / Resolution</p>
            </div>
            <p className="whitespace-pre-wrap text-sm">{kase.resolution}</p>
            {resolverName && kase.resolved_at && (
              <p className="text-xs text-muted">
                Resolved by {resolverName} on{" "}
                {new Date(kase.resolved_at).toLocaleDateString("en-GB", {
                  day: "2-digit",
                  month: "long",
                  year: "numeric",
                })}
              </p>
            )}
          </Card>
        )}

        {/* Resolve panel (open cases) */}
        {isOpen && (
          resolving ? (
            <Card className="space-y-3">
              <p className="text-sm font-medium">Mark as resolved</p>
              <form onSubmit={handleResolve} className="space-y-3">
                {resolveError && <p className="text-xs text-status-red">{resolveError}</p>}
                <div>
                  <Label htmlFor="resolution">Outcome / resolution</Label>
                  <textarea
                    id="resolution"
                    value={resolution}
                    onChange={(e) => setResolution(e.target.value)}
                    rows={4}
                    placeholder="Describe the hearing outcome, sanction applied, or reason the case is closed…"
                    className="mt-1 block w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                    required
                  />
                </div>
                <div className="flex gap-2">
                  <Button type="submit" loading={resolveLoading}>
                    Confirm resolution
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      setResolving(false);
                      setResolveError(null);
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              </form>
            </Card>
          ) : (
            <Button variant="secondary" onClick={() => setResolving(true)}>
              Mark resolved
            </Button>
          )
        )}
      </div>

      {/* Right / sidebar */}
      <div className="space-y-6">
        {/* Case metadata */}
        <Card className="space-y-3">
          <p className="text-sm font-medium">Case details</p>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between">
              <dt className="text-muted">Employee</dt>
              <dd className="font-medium">{employeeName}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">Type</dt>
              <dd>{CASE_TYPE_LABEL[kase.case_type]}</dd>
            </div>
          </dl>
        </Card>

        {/* Evidence / attachments */}
        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium">Evidence / Documents</p>
            <span className="text-xs text-muted">{documents.length} file{documents.length !== 1 ? "s" : ""}</span>
          </div>

          {uploadError && <p className="text-xs text-status-red">{uploadError}</p>}

          {documents.length === 0 ? (
            <p className="text-xs text-muted">No attachments yet.</p>
          ) : (
            <ul className="space-y-2">
              {documents.map((doc) => (
                <li key={doc.id} className="flex items-center gap-2">
                  <FileText className="h-4 w-4 shrink-0 text-muted" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm">{fileName(doc.file_path)}</p>
                    <p className="text-xs text-muted">
                      {doc.uploader_name} ·{" "}
                      {new Date(doc.uploaded_at).toLocaleDateString("en-GB", {
                        day: "2-digit",
                        month: "short",
                        year: "numeric",
                      })}
                    </p>
                  </div>
                  <button
                    onClick={() => handleDownload(doc)}
                    disabled={downloadingId === doc.id}
                    className="shrink-0 text-muted hover:text-foreground disabled:opacity-50"
                    title="Download"
                  >
                    <Download className="h-4 w-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}

          {/* Upload — allowed even on resolved cases (evidence can be added post-resolution) */}
          <div>
            <input
              ref={fileRef}
              type="file"
              className="hidden"
              onChange={handleFileChange}
            />
            <Button
              variant="secondary"
              size="md"
              loading={uploading}
              onClick={() => fileRef.current?.click()}
              className="w-full"
            >
              <Upload className="mr-2 h-4 w-4" />
              Attach file
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
}
