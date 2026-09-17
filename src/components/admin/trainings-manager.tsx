"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createTraining, setTrainingStatus } from "@/lib/training/actions";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";
import type { TrainingStatus } from "@/lib/types/enums";

type Session = {
  id: string;
  title: string;
  description: string | null;
  scheduled_date: string;
  cost: number | null;
  status: TrainingStatus;
  attendeeCount: number;
  attendedCount: number;
};

export function TrainingsManager({ sessions }: { sessions: Session[] }) {
  const router = useRouter();

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [scheduledDate, setScheduledDate] = useState("");
  const [cost, setCost] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const result = await createTraining({
      title,
      description,
      scheduledDate,
      cost: cost ? parseFloat(cost) : null,
    });

    setLoading(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setTitle("");
    setDescription("");
    setScheduledDate("");
    setCost("");
    router.refresh();
  }

  async function handleStatusChange(sessionId: string, status: TrainingStatus) {
    setBusyId(sessionId);
    await setTrainingStatus(sessionId, status);
    setBusyId(null);
    router.refresh();
  }

  return (
    <div className="space-y-6">
      <Card className="space-y-3">
        <p className="text-sm font-medium">Log a training session</p>
        <form onSubmit={handleCreate} className="space-y-3">
          {error && <p className="text-xs text-status-red">{error}</p>}
          <div>
            <Label htmlFor="trainingTitle">Title</Label>
            <Input
              id="trainingTitle"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Fire Safety Refresher"
              required
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="trainingDate">Date</Label>
              <Input
                id="trainingDate"
                type="date"
                value={scheduledDate}
                onChange={(e) => setScheduledDate(e.target.value)}
                required
              />
            </div>
            <div>
              <Label htmlFor="trainingCost">Cost (optional)</Label>
              <Input
                id="trainingCost"
                type="number"
                min="0"
                step="0.01"
                value={cost}
                onChange={(e) => setCost(e.target.value)}
              />
            </div>
          </div>
          <div>
            <Label htmlFor="trainingDescription">Description (optional)</Label>
            <textarea
              id="trainingDescription"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm outline-none focus:border-primary"
            />
          </div>
          <Button type="submit" loading={loading}>
            Log session
          </Button>
        </form>
      </Card>

      <Card className="space-y-3">
        <p className="text-sm font-medium">Sessions</p>
        {sessions.length === 0 && (
          <p className="text-sm text-muted">No training sessions yet — log one above.</p>
        )}
        <div className="space-y-2">
          {sessions.map((session) => (
            <div
              key={session.id}
              className="flex flex-col gap-2 border-t border-border pt-3 first:border-0 first:pt-0 sm:flex-row sm:items-center sm:justify-between"
            >
              <div>
                <Link
                  href={`/admin/training/${session.id}`}
                  className="font-medium text-primary hover:underline"
                >
                  {session.title}
                </Link>
                <p className="text-xs text-muted">
                  {session.scheduled_date}
                  {" · "}
                  {session.attendeeCount} attendee{session.attendeeCount === 1 ? "" : "s"}
                  {session.attendeeCount > 0 ? ` (${session.attendedCount} attended)` : ""}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <StatusBadge status={session.status} />
                {session.status === "scheduled" && (
                  <>
                    <Button
                      variant="secondary"
                      size="md"
                      className="h-8 px-3 text-xs"
                      loading={busyId === session.id}
                      onClick={() => handleStatusChange(session.id, "completed")}
                    >
                      Mark completed
                    </Button>
                    <Button
                      variant="ghost"
                      size="md"
                      className="h-8 px-3 text-xs text-status-red"
                      loading={busyId === session.id}
                      onClick={() => handleStatusChange(session.id, "cancelled")}
                    >
                      Cancel
                    </Button>
                  </>
                )}
                {session.status !== "scheduled" && (
                  <Button
                    variant="secondary"
                    size="md"
                    className="h-8 px-3 text-xs"
                    loading={busyId === session.id}
                    onClick={() => handleStatusChange(session.id, "scheduled")}
                  >
                    Reopen
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
