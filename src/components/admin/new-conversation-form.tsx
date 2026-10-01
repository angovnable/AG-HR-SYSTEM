"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { BulkMessageForm } from "@/components/admin/bulk-message-form";
import { createChannel, getOrCreateDirectConversation } from "@/lib/messaging/actions";
import type { Recipient } from "@/lib/recipients/selection";

type Scope = "direct" | "multiple" | "broadcast" | "department";

export function NewConversationForm({
  employees,
  departments,
  organizationId,
  recipients,
  workLocations,
}: {
  employees: { id: string; full_name: string; department: string | null }[];
  departments: { id: string; name: string }[];
  organizationId: string;
  recipients: Recipient[];
  workLocations: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [scope, setScope] = useState<Scope>("direct");
  const [employeeId, setEmployeeId] = useState(employees[0]?.id ?? "");
  const [department, setDepartment] = useState(departments[0]?.id ?? "");
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const departmentName = departments.find((d) => d.id === department)?.name ?? "";

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (scope === "multiple") return; // handled by <BulkMessageForm />
    setError(null);
    setLoading(true);

    if (scope === "direct") {
      if (!employeeId) {
        setLoading(false);
        setError("Choose an employee.");
        return;
      }
      const result = await getOrCreateDirectConversation(employeeId);
      setLoading(false);
      if (!result.ok) return setError(result.error);
      router.push(`/admin/messages/${result.data.conversationId}`);
      return;
    }

    const result = await createChannel({
      scope,
      departmentId: scope === "department" ? department : undefined,
      title: title || (scope === "department" ? `${departmentName} department` : "All staff"),
    });
    setLoading(false);
    if (!result.ok) return setError(result.error);
    router.push(`/admin/messages/${result.data.conversationId}`);
  }

  return (
    <Card className={(scope === "multiple" ? "max-w-2xl" : "max-w-md") + " space-y-4"}>
      <div className="flex gap-2">
        {(
          [
            { value: "direct", label: "Direct message" },
            { value: "multiple", label: "Several people" },
            { value: "broadcast", label: "Broadcast" },
            { value: "department", label: "Department" },
          ] as const
        ).map((opt) => (
          <button
            key={opt.value}
            type="button"
            onClick={() => setScope(opt.value)}
            className={
              "flex-1 rounded-lg border px-2 py-1.5 text-xs font-medium " +
              (scope === opt.value
                ? "border-primary bg-primary/10 text-primary"
                : "border-border text-foreground/70 hover:bg-background")
            }
          >
            {opt.label}
          </button>
        ))}
      </div>

      {scope === "multiple" ? (
        <BulkMessageForm
          organizationId={organizationId}
          recipients={recipients}
          departments={departments}
          workLocations={workLocations}
        />
      ) : (
      <form onSubmit={handleSubmit} className="space-y-3">
        {error && <p className="text-sm text-status-red">{error}</p>}

        {scope === "direct" && (
          <div>
            <Label htmlFor="employee">Employee</Label>
            <select
              id="employee"
              value={employeeId}
              onChange={(e) => setEmployeeId(e.target.value)}
              className="h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary"
            >
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.full_name}
                </option>
              ))}
            </select>
          </div>
        )}

        {scope === "department" && (
          <div>
            <Label htmlFor="department">Department</Label>
            <select
              id="department"
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              className="h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary"
            >
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {scope !== "direct" && (
          <div>
            <Label htmlFor="title">Channel name</Label>
            <Input
              id="title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={scope === "department" ? `${departmentName} department` : "All staff"}
            />
          </div>
        )}

        <Button type="submit" loading={loading} className="w-full">
          Start conversation
        </Button>
      </form>
      )}
    </Card>
  );
}
