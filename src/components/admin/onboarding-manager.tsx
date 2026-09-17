"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  completeOnboardingTask,
  createOnboardingChecklistItem,
  setOnboardingChecklistItemStatus,
  uncompleteOnboardingTask,
} from "@/lib/onboarding/actions";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import type { RowStatus } from "@/lib/types/enums";

type TemplateItem = {
  id: string;
  task_name: string;
  sort_order: number;
  status: RowStatus;
};

type Hire = {
  profileId: string;
  fullName: string;
  tasks: { id: string; task_name: string; completed_at: string | null }[];
};

export function OnboardingManager({
  template,
  hires,
}: {
  template: TemplateItem[];
  hires: Hire[];
}) {
  const router = useRouter();

  const [taskName, setTaskName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  async function handleAddItem(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    const result = await createOnboardingChecklistItem({
      taskName,
      sortOrder: template.length,
    });
    setLoading(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setTaskName("");
    router.refresh();
  }

  async function toggleItem(item: TemplateItem) {
    setBusyId(item.id);
    const next: RowStatus = item.status === "active" ? "inactive" : "active";
    await setOnboardingChecklistItemStatus(item.id, next);
    setBusyId(null);
    router.refresh();
  }

  async function toggleTask(taskId: string, completed: boolean) {
    setBusyId(taskId);
    if (completed) {
      await uncompleteOnboardingTask(taskId);
    } else {
      await completeOnboardingTask(taskId);
    }
    setBusyId(null);
    router.refresh();
  }

  return (
    <div className="space-y-6">
      <Card className="space-y-3">
        <p className="text-sm font-medium">Checklist template</p>
        <p className="text-xs text-muted">
          Every active task here is auto-assigned to a candidate the moment they&apos;re hired.
          Editing this list never changes checklists already assigned.
        </p>
        <div className="space-y-1">
          {template.map((item) => (
            <div
              key={item.id}
              className="flex items-center justify-between border-t border-border pt-2 first:border-0 first:pt-0 text-sm"
            >
              <span className={item.status === "inactive" ? "text-muted line-through" : ""}>
                {item.task_name}
              </span>
              <Button
                variant={item.status === "active" ? "secondary" : "primary"}
                size="md"
                className="h-8 px-3 text-xs"
                loading={busyId === item.id}
                onClick={() => toggleItem(item)}
              >
                {item.status === "active" ? "Deactivate" : "Reactivate"}
              </Button>
            </div>
          ))}
          {template.length === 0 && (
            <p className="text-sm text-muted">No template tasks yet — add one below.</p>
          )}
        </div>
        <form onSubmit={handleAddItem} className="flex flex-col gap-3 border-t border-border pt-3 sm:flex-row sm:items-end">
          {error && <p className="text-xs text-status-red">{error}</p>}
          <div className="flex-1">
            <Label htmlFor="taskName">New task</Label>
            <Input
              id="taskName"
              value={taskName}
              onChange={(e) => setTaskName(e.target.value)}
              placeholder="e.g. Issue staff ID card"
              required
            />
          </div>
          <Button type="submit" loading={loading}>
            Add task
          </Button>
        </form>
      </Card>

      <Card className="space-y-3">
        <p className="text-sm font-medium">New hire progress</p>
        {hires.length === 0 && (
          <p className="text-sm text-muted">No onboarding checklists assigned yet.</p>
        )}
        <div className="space-y-4">
          {hires.map((hire) => {
            const doneCount = hire.tasks.filter((t) => t.completed_at).length;
            return (
              <div key={hire.profileId} className="border-t border-border pt-3 first:border-0 first:pt-0">
                <p className="text-sm font-medium">
                  {hire.fullName}{" "}
                  <span className="font-normal text-muted">
                    ({doneCount}/{hire.tasks.length} done)
                  </span>
                </p>
                <div className="mt-2 space-y-1">
                  {hire.tasks.map((task) => {
                    const completed = Boolean(task.completed_at);
                    return (
                      <label
                        key={task.id}
                        className="flex items-center gap-2 text-sm"
                      >
                        <input
                          type="checkbox"
                          checked={completed}
                          disabled={busyId === task.id}
                          onChange={() => toggleTask(task.id, completed)}
                          className="h-4 w-4 rounded border-border text-primary focus:ring-primary/30"
                        />
                        <span className={completed ? "text-muted line-through" : ""}>
                          {task.task_name}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </Card>
    </div>
  );
}
