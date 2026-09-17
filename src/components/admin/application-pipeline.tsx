"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Download, Upload } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import {
  attachApplicationResume,
  createApplication,
  deleteInterview,
  getApplicationResumeUrl,
  hireCandidate,
  recordInterviewOutcome,
  scheduleInterview,
  updateApplicationStatus,
} from "@/lib/recruitment/actions";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import {
  APPLICATION_STATUS_LABEL,
  APPLICATION_STATUS_ORDER,
  type ApplicationStatus,
  type EmploymentType,
} from "@/lib/types/enums";

type Application = {
  id: string;
  candidate_name: string;
  email: string;
  phone: string | null;
  resume_file_path: string | null;
  status: ApplicationStatus;
  hired_profile_id: string | null;
  created_at: string;
};

type Interview = {
  id: string;
  application_id: string;
  scheduled_at: string;
  interviewer_id: string | null;
  score: number | null;
  notes: string | null;
};

const MOVABLE_STATUSES = APPLICATION_STATUS_ORDER.filter(
  (s) => s !== "hired",
) as Exclude<ApplicationStatus, "hired">[];

export function ApplicationPipeline({
  jobPostingId,
  organizationId,
  applications,
  interviews,
  interviewers,
  workLocations,
}: {
  jobPostingId: string;
  organizationId: string;
  applications: Application[];
  interviews: Interview[];
  interviewers: { id: string; full_name: string }[];
  workLocations: { id: string; name: string }[];
}) {
  const router = useRouter();

  // --- Add candidate ---
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [addError, setAddError] = useState<string | null>(null);
  const [addLoading, setAddLoading] = useState(false);

  async function handleAddCandidate(e: React.FormEvent) {
    e.preventDefault();
    setAddError(null);
    setAddLoading(true);
    const result = await createApplication({ jobPostingId, candidateName: name, email, phone });
    setAddLoading(false);
    if (!result.ok) {
      setAddError(result.error);
      return;
    }
    setName("");
    setEmail("");
    setPhone("");
    router.refresh();
  }

  return (
    <div className="space-y-6">
      <Card className="space-y-3">
        <p className="text-sm font-medium">Add a candidate</p>
        <form onSubmit={handleAddCandidate} className="grid gap-3 sm:grid-cols-4 sm:items-end">
          {addError && <p className="sm:col-span-4 text-xs text-status-red">{addError}</p>}
          <div>
            <Label htmlFor="candName">Full name</Label>
            <Input id="candName" value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div>
            <Label htmlFor="candEmail">Email</Label>
            <Input
              id="candEmail"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>
          <div>
            <Label htmlFor="candPhone">Phone (optional)</Label>
            <Input id="candPhone" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </div>
          <Button type="submit" loading={addLoading}>
            Add candidate
          </Button>
        </form>
      </Card>

      <div className="space-y-4">
        {applications.length === 0 && (
          <Card>
            <p className="text-sm text-muted">No candidates added yet.</p>
          </Card>
        )}
        {applications.map((application) => (
          <ApplicationCard
            key={application.id}
            application={application}
            jobPostingId={jobPostingId}
            organizationId={organizationId}
            interviews={interviews.filter((i) => i.application_id === application.id)}
            interviewers={interviewers}
            workLocations={workLocations}
          />
        ))}
      </div>
    </div>
  );
}

function ApplicationCard({
  application,
  jobPostingId,
  organizationId,
  interviews,
  interviewers,
  workLocations,
}: {
  application: Application;
  jobPostingId: string;
  organizationId: string;
  interviews: Interview[];
  interviewers: { id: string; full_name: string }[];
  workLocations: { id: string; name: string }[];
}) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [statusLoading, setStatusLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [resumeError, setResumeError] = useState<string | null>(null);
  const [showInterviewForm, setShowInterviewForm] = useState(false);
  const [showHireForm, setShowHireForm] = useState(false);

  async function handleStatusChange(status: Exclude<ApplicationStatus, "hired">) {
    setStatusLoading(true);
    await updateApplicationStatus(application.id, jobPostingId, status);
    setStatusLoading(false);
    router.refresh();
  }

  async function handleResumeUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploading(true);
    setResumeError(null);

    // Path convention matches the storage policies in 0014: {org}/{application}/{filename}.
    const supabase = createClient();
    const path = `${organizationId}/${application.id}/${Date.now()}-${file.name}`;
    const { error: uploadError } = await supabase.storage
      .from("recruitment-documents")
      .upload(path, file);

    if (uploadError) {
      setUploading(false);
      setResumeError("Couldn't upload the resume. Please try again.");
      return;
    }

    const result = await attachApplicationResume(application.id, jobPostingId, path);
    setUploading(false);
    if (!result.ok) {
      setResumeError(result.error);
      return;
    }
    router.refresh();
  }

  async function handleDownloadResume() {
    if (!application.resume_file_path) return;
    const result = await getApplicationResumeUrl(application.resume_file_path);
    if (result.ok) window.open(result.data.url, "_blank");
  }

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-medium">{application.candidate_name}</p>
          <p className="text-xs text-muted">
            {application.email}
            {application.phone ? ` · ${application.phone}` : ""}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {application.status === "hired" ? (
            <span className="rounded-full bg-status-green-bg px-2.5 py-1 text-sm font-medium text-status-green">
              Hired
            </span>
          ) : (
            <select
              value={application.status}
              disabled={statusLoading}
              onChange={(e) => handleStatusChange(e.target.value as Exclude<ApplicationStatus, "hired">)}
              className="h-9 rounded-lg border border-border bg-surface px-2 text-sm outline-none focus:border-primary"
            >
              {MOVABLE_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {APPLICATION_STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 text-xs">
        {application.resume_file_path ? (
          <button
            type="button"
            onClick={handleDownloadResume}
            className="inline-flex items-center gap-1 text-primary hover:underline"
          >
            <Download className="h-3.5 w-3.5" /> Resume
          </button>
        ) : (
          <span className="text-muted">No resume attached</span>
        )}
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={uploading}
          className="inline-flex items-center gap-1 text-primary hover:underline disabled:opacity-50"
        >
          <Upload className="h-3.5 w-3.5" /> {uploading ? "Uploading…" : "Upload resume"}
        </button>
        <input ref={fileInputRef} type="file" className="hidden" onChange={handleResumeUpload} />
        {resumeError && <span className="text-status-red">{resumeError}</span>}
      </div>

      {interviews.length > 0 && (
        <div className="space-y-2 border-t border-border pt-3">
          {interviews.map((interview) => (
            <InterviewRow
              key={interview.id}
              interview={interview}
              jobPostingId={jobPostingId}
              interviewers={interviewers}
            />
          ))}
        </div>
      )}

      {application.status !== "hired" && (
        <div className="flex flex-wrap gap-2 border-t border-border pt-3">
          <Button
            variant="secondary"
            size="md"
            className="h-8 px-3 text-xs"
            onClick={() => setShowInterviewForm((v) => !v)}
          >
            {showInterviewForm ? "Cancel" : "Schedule interview"}
          </Button>
          <Button
            variant="primary"
            size="md"
            className="h-8 px-3 text-xs"
            onClick={() => setShowHireForm((v) => !v)}
          >
            {showHireForm ? "Cancel" : "Hire"}
          </Button>
        </div>
      )}

      {showInterviewForm && (
        <ScheduleInterviewForm
          applicationId={application.id}
          jobPostingId={jobPostingId}
          interviewers={interviewers}
          onDone={() => setShowInterviewForm(false)}
        />
      )}

      {showHireForm && (
        <HireForm
          applicationId={application.id}
          workLocations={workLocations}
          onDone={() => setShowHireForm(false)}
        />
      )}
    </Card>
  );
}

function InterviewRow({
  interview,
  jobPostingId,
  interviewers,
}: {
  interview: Interview;
  jobPostingId: string;
  interviewers: { id: string; full_name: string }[];
}) {
  const router = useRouter();
  const [score, setScore] = useState(interview.score?.toString() ?? "");
  const [notes, setNotes] = useState(interview.notes ?? "");
  const [saving, setSaving] = useState(false);

  const interviewerName =
    interviewers.find((i) => i.id === interview.interviewer_id)?.full_name ?? "Unassigned";

  async function handleSave() {
    setSaving(true);
    await recordInterviewOutcome(interview.id, jobPostingId, {
      score: score ? Number(score) : null,
      notes,
    });
    setSaving(false);
    router.refresh();
  }

  async function handleDelete() {
    await deleteInterview(interview.id, jobPostingId);
    router.refresh();
  }

  return (
    <div className="rounded-lg border border-border p-2 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>
          {new Date(interview.scheduled_at).toLocaleString()} · {interviewerName}
        </span>
        <button type="button" onClick={handleDelete} className="text-xs text-status-red hover:underline">
          Remove
        </button>
      </div>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <div>
          <Label htmlFor={`score-${interview.id}`} className="mb-1 block text-xs">
            Score (1-5)
          </Label>
          <select
            id={`score-${interview.id}`}
            value={score}
            onChange={(e) => setScore(e.target.value)}
            className="h-8 rounded-lg border border-border bg-surface px-2 text-xs outline-none focus:border-primary"
          >
            <option value="">—</option>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </div>
        <div className="flex-1">
          <Label htmlFor={`notes-${interview.id}`} className="mb-1 block text-xs">
            Notes
          </Label>
          <Input
            id={`notes-${interview.id}`}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="h-8 text-xs"
          />
        </div>
        <Button size="md" className="h-8 px-3 text-xs" loading={saving} onClick={handleSave}>
          Save
        </Button>
      </div>
    </div>
  );
}

function ScheduleInterviewForm({
  applicationId,
  jobPostingId,
  interviewers,
  onDone,
}: {
  applicationId: string;
  jobPostingId: string;
  interviewers: { id: string; full_name: string }[];
  onDone: () => void;
}) {
  const router = useRouter();
  const [scheduledAt, setScheduledAt] = useState("");
  const [interviewerId, setInterviewerId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    const result = await scheduleInterview({
      applicationId,
      jobPostingId,
      scheduledAt: new Date(scheduledAt).toISOString(),
      interviewerId: interviewerId || null,
    });
    setLoading(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    onDone();
    router.refresh();
  }

  return (
    <form onSubmit={handleSubmit} className="grid gap-2 border-t border-border pt-3 sm:grid-cols-3 sm:items-end">
      {error && <p className="sm:col-span-3 text-xs text-status-red">{error}</p>}
      <div>
        <Label htmlFor={`sched-${applicationId}`}>When</Label>
        <Input
          id={`sched-${applicationId}`}
          type="datetime-local"
          value={scheduledAt}
          onChange={(e) => setScheduledAt(e.target.value)}
          required
        />
      </div>
      <div>
        <Label htmlFor={`interviewer-${applicationId}`}>Interviewer</Label>
        <select
          id={`interviewer-${applicationId}`}
          value={interviewerId}
          onChange={(e) => setInterviewerId(e.target.value)}
          className="h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary"
        >
          <option value="">Unassigned</option>
          {interviewers.map((i) => (
            <option key={i.id} value={i.id}>
              {i.full_name}
            </option>
          ))}
        </select>
      </div>
      <Button type="submit" loading={loading}>
        Schedule
      </Button>
    </form>
  );
}

const EMPLOYMENT_TYPES: EmploymentType[] = ["permanent", "contract", "probation", "intern"];

function HireForm({
  applicationId,
  workLocations,
  onDone,
}: {
  applicationId: string;
  workLocations: { id: string; name: string }[];
  onDone: () => void;
}) {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [workLocationId, setWorkLocationId] = useState("");
  const [baseSalary, setBaseSalary] = useState("");
  const [employmentType, setEmploymentType] = useState<EmploymentType>("probation");
  const [contractStartDate, setContractStartDate] = useState("");
  const [contractEndDate, setContractEndDate] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<{ temporaryPassword: string; tasksAssigned: number } | null>(
    null,
  );

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    const outcome = await hireCandidate({
      applicationId,
      username,
      workLocationId: workLocationId || null,
      baseSalary: baseSalary ? parseFloat(baseSalary) : null,
      employmentType,
      contractStartDate: contractStartDate || null,
      contractEndDate: contractEndDate || null,
    });
    setLoading(false);
    if (!outcome.ok) {
      setError(outcome.error);
      return;
    }
    setResult({ temporaryPassword: outcome.temporaryPassword, tasksAssigned: outcome.tasksAssigned });
    router.refresh();
  }

  if (result) {
    return (
      <div className="space-y-1 border-t border-border pt-3 text-sm">
        <p className="font-medium text-status-green">Hired — account created.</p>
        <p className="text-muted">
          Temporary password: <span className="font-mono">{result.temporaryPassword}</span>
        </p>
        <p className="text-muted">
          {result.tasksAssigned} onboarding task{result.tasksAssigned === 1 ? "" : "s"} assigned.
        </p>
        <Button variant="secondary" size="md" className="h-8 px-3 text-xs" onClick={onDone}>
          Close
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3 border-t border-border pt-3">
      {error && <p className="text-xs text-status-red">{error}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor={`username-${applicationId}`}>Username</Label>
          <Input
            id={`username-${applicationId}`}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            required
          />
        </div>
        <div>
          <Label htmlFor={`location-${applicationId}`}>Work location (optional)</Label>
          <select
            id={`location-${applicationId}`}
            value={workLocationId}
            onChange={(e) => setWorkLocationId(e.target.value)}
            className="h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary"
          >
            <option value="">Unassigned</option>
            {workLocations.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Label htmlFor={`salary-${applicationId}`}>Base salary (optional)</Label>
          <Input
            id={`salary-${applicationId}`}
            type="number"
            value={baseSalary}
            onChange={(e) => setBaseSalary(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor={`employment-${applicationId}`}>Employment type</Label>
          <select
            id={`employment-${applicationId}`}
            value={employmentType}
            onChange={(e) => setEmploymentType(e.target.value as EmploymentType)}
            className="h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary"
          >
            {EMPLOYMENT_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Label htmlFor={`start-${applicationId}`}>Contract start (optional)</Label>
          <Input
            id={`start-${applicationId}`}
            type="date"
            value={contractStartDate}
            onChange={(e) => setContractStartDate(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor={`end-${applicationId}`}>Contract end (optional)</Label>
          <Input
            id={`end-${applicationId}`}
            type="date"
            value={contractEndDate}
            onChange={(e) => setContractEndDate(e.target.value)}
          />
        </div>
      </div>
      <Button type="submit" loading={loading}>
        Confirm hire
      </Button>
    </form>
  );
}
