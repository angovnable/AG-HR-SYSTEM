"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createJobPosting, setJobPostingStatus } from "@/lib/recruitment/actions";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";
import type { JobPostingStatus } from "@/lib/types/enums";

type Department = { id: string; name: string };
type Position = { id: string; department_id: string; title: string };
type JobPosting = {
  id: string;
  title: string;
  department_id: string | null;
  position_id: string | null;
  status: JobPostingStatus;
  created_at: string;
  applicationCount: number;
  hiredCount: number;
};

export function JobPostingsManager({
  postings,
  departments,
  positions,
}: {
  postings: JobPosting[];
  departments: Department[];
  positions: Position[];
}) {
  const router = useRouter();

  const [title, setTitle] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [positionId, setPositionId] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const availablePositions = positions.filter(
    (p) => !departmentId || p.department_id === departmentId,
  );

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const result = await createJobPosting({
      title,
      departmentId: departmentId || null,
      positionId: positionId || null,
      description,
    });

    setLoading(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setTitle("");
    setDepartmentId("");
    setPositionId("");
    setDescription("");
    router.refresh();
  }

  async function toggleStatus(posting: JobPosting) {
    setBusyId(posting.id);
    const next: JobPostingStatus = posting.status === "open" ? "closed" : "open";
    await setJobPostingStatus(posting.id, next);
    setBusyId(null);
    router.refresh();
  }

  return (
    <div className="space-y-6">
      <Card className="space-y-3">
        <p className="text-sm font-medium">Open a job posting</p>
        <form onSubmit={handleCreate} className="space-y-3">
          {error && <p className="text-xs text-status-red">{error}</p>}
          <div>
            <Label htmlFor="postingTitle">Title</Label>
            <Input
              id="postingTitle"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Machine Operator"
              required
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="postingDept">Department (optional)</Label>
              <select
                id="postingDept"
                value={departmentId}
                onChange={(e) => {
                  setDepartmentId(e.target.value);
                  setPositionId("");
                }}
                className="h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary"
              >
                <option value="">No department</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label htmlFor="postingPosition">Position (optional)</Label>
              <select
                id="postingPosition"
                value={positionId}
                onChange={(e) => setPositionId(e.target.value)}
                className="h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary"
              >
                <option value="">No specific position</option>
                {availablePositions.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <Label htmlFor="postingDescription">Description (optional)</Label>
            <textarea
              id="postingDescription"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm outline-none focus:border-primary"
            />
          </div>
          <Button type="submit" loading={loading}>
            Create posting
          </Button>
        </form>
      </Card>

      <Card className="space-y-3">
        <p className="text-sm font-medium">Postings</p>
        {postings.length === 0 && (
          <p className="text-sm text-muted">No job postings yet — create one above.</p>
        )}
        <div className="space-y-2">
          {postings.map((posting) => (
            <div
              key={posting.id}
              className="flex flex-col gap-2 border-t border-border pt-3 first:border-0 first:pt-0 sm:flex-row sm:items-center sm:justify-between"
            >
              <div>
                <Link
                  href={`/admin/recruitment/${posting.id}`}
                  className="font-medium text-primary hover:underline"
                >
                  {posting.title}
                </Link>
                <p className="text-xs text-muted">
                  {posting.applicationCount} candidate{posting.applicationCount === 1 ? "" : "s"}
                  {posting.hiredCount > 0 ? ` · ${posting.hiredCount} hired` : ""}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <StatusBadge status={posting.status} />
                <Button
                  variant="secondary"
                  size="md"
                  className="h-8 px-3 text-xs"
                  loading={busyId === posting.id}
                  onClick={() => toggleStatus(posting)}
                >
                  {posting.status === "open" ? "Close" : "Reopen"}
                </Button>
              </div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
