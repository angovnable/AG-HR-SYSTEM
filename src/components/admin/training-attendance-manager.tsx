"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Download, Trash2, Upload } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import {
  addTrainingAttendees,
  deleteTrainingCertificate,
  markAttendance,
  recordTrainingCertificate,
  removeTrainingAttendee,
} from "@/lib/training/actions";
import { getEmployeeDocumentUrl } from "@/lib/documents/actions";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

type Attendee = {
  id: string; // training_attendance.id
  profile_id: string;
  full_name: string;
  attended: boolean;
  certificate_file_path: string | null;
};

type Employee = { id: string; full_name: string };

export function TrainingAttendanceManager({
  trainingId,
  organizationId,
  attendees,
  availableEmployees,
}: {
  trainingId: string;
  organizationId: string;
  attendees: Attendee[];
  availableEmployees: Employee[];
}) {
  const router = useRouter();

  // --- Add attendees ---
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [addError, setAddError] = useState<string | null>(null);
  const [addLoading, setAddLoading] = useState(false);

  function toggleSelected(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleAddAttendees() {
    setAddError(null);
    setAddLoading(true);
    const result = await addTrainingAttendees(trainingId, Array.from(selected));
    setAddLoading(false);
    if (!result.ok) {
      setAddError(result.error);
      return;
    }
    setSelected(new Set());
    router.refresh();
  }

  return (
    <div className="space-y-6">
      <Card className="space-y-3">
        <p className="text-sm font-medium">Attendees</p>
        {attendees.length === 0 && (
          <p className="text-sm text-muted">No attendees added yet — add some below.</p>
        )}
        <div className="space-y-3">
          {attendees.map((attendee) => (
            <AttendeeRow
              key={attendee.id}
              attendee={attendee}
              trainingId={trainingId}
              organizationId={organizationId}
            />
          ))}
        </div>
      </Card>

      <Card className="space-y-3">
        <p className="text-sm font-medium">Add attendees</p>
        {availableEmployees.length === 0 ? (
          <p className="text-sm text-muted">Every active employee is already on this session.</p>
        ) : (
          <>
            {addError && <p className="text-xs text-status-red">{addError}</p>}
            <div className="max-h-64 space-y-1 overflow-y-auto">
              {availableEmployees.map((employee) => (
                <label key={employee.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={selected.has(employee.id)}
                    onChange={() => toggleSelected(employee.id)}
                    className="h-4 w-4 rounded border-border text-primary focus:ring-primary/30"
                  />
                  {employee.full_name}
                </label>
              ))}
            </div>
            <Button
              type="button"
              loading={addLoading}
              disabled={selected.size === 0}
              onClick={handleAddAttendees}
            >
              Add {selected.size > 0 ? `${selected.size} ` : ""}attendee{selected.size === 1 ? "" : "s"}
            </Button>
          </>
        )}
      </Card>
    </div>
  );
}

function AttendeeRow({
  attendee,
  trainingId,
  organizationId,
}: {
  attendee: Attendee;
  trainingId: string;
  organizationId: string;
}) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [attendedLoading, setAttendedLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleToggleAttended() {
    setAttendedLoading(true);
    await markAttendance(attendee.id, trainingId, !attendee.attended);
    setAttendedLoading(false);
    router.refresh();
  }

  async function handleUploadCertificate(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setUploading(true);
    setError(null);

    const supabase = createClient();
    const path = `${organizationId}/${attendee.profile_id}/training_certificate/${Date.now()}-${file.name}`;
    const { error: uploadError } = await supabase.storage
      .from("employee-documents")
      .upload(path, file);

    if (uploadError) {
      setUploading(false);
      setError("Couldn't upload the certificate. Please try again.");
      return;
    }

    const result = await recordTrainingCertificate({
      attendanceId: attendee.id,
      trainingId,
      employeeId: attendee.profile_id,
      filePath: path,
    });

    setUploading(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    router.refresh();
  }

  async function handleDownloadCertificate() {
    if (!attendee.certificate_file_path) return;
    const result = await getEmployeeDocumentUrl(attendee.certificate_file_path);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    window.open(result.data.url, "_blank", "noopener,noreferrer");
  }

  async function handleRemoveCertificate() {
    if (!attendee.certificate_file_path) return;
    setUploading(true);
    setError(null);
    const result = await deleteTrainingCertificate(
      attendee.id,
      trainingId,
      attendee.certificate_file_path,
    );
    setUploading(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    router.refresh();
  }

  async function handleRemoveAttendee() {
    setRemoving(true);
    setError(null);
    const result = await removeTrainingAttendee(attendee.id, trainingId);
    setRemoving(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    router.refresh();
  }

  return (
    <div className="space-y-2 border-t border-border pt-3 first:border-0 first:pt-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            checked={attendee.attended}
            disabled={attendedLoading}
            onChange={handleToggleAttended}
            className="h-4 w-4 rounded border-border text-primary focus:ring-primary/30"
          />
          {attendee.full_name}
          {attendee.attended && <span className="text-xs font-normal text-status-green">Attended</span>}
        </label>
        <button
          type="button"
          onClick={handleRemoveAttendee}
          disabled={removing || Boolean(attendee.certificate_file_path)}
          aria-label="Remove attendee"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-status-red hover:bg-status-red-bg disabled:opacity-40"
        >
          <Trash2 size={16} />
        </button>
      </div>

      {error && <p className="text-xs text-status-red">{error}</p>}

      <div className="flex items-center gap-3 pl-6 text-xs">
        <input ref={fileInputRef} type="file" className="hidden" onChange={handleUploadCertificate} />
        {attendee.certificate_file_path ? (
          <>
            <button
              type="button"
              onClick={handleDownloadCertificate}
              className="inline-flex items-center gap-1 text-primary hover:underline"
            >
              <Download className="h-3.5 w-3.5" /> Certificate
            </button>
            <button
              type="button"
              onClick={handleRemoveCertificate}
              disabled={uploading}
              className="text-muted hover:underline disabled:opacity-50"
            >
              Remove
            </button>
          </>
        ) : (
          <Button
            type="button"
            variant="secondary"
            size="md"
            className="h-7 px-2.5 text-xs"
            loading={uploading}
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={14} />
            Upload certificate
          </Button>
        )}
      </div>
    </div>
  );
}
