"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { updateEmployeeOrgInfo } from "@/lib/org-structure/actions";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import type { EmploymentType } from "@/lib/types/enums";

const EMPLOYMENT_TYPES: { value: EmploymentType; label: string }[] = [
  { value: "permanent", label: "Permanent" },
  { value: "contract", label: "Contract" },
  { value: "probation", label: "Probation" },
  { value: "intern", label: "Intern" },
];

export function EmployeeOrgInfoForm({
  employeeId,
  departments,
  positions,
  managerCandidates,
  initial,
}: {
  employeeId: string;
  departments: { id: string; name: string }[];
  positions: { id: string; department_id: string; title: string }[];
  managerCandidates: { id: string; full_name: string }[];
  initial: {
    departmentId: string | null;
    positionId: string | null;
    reportingManagerId: string | null;
    employmentType: EmploymentType;
    contractStartDate: string | null;
    contractEndDate: string | null;
  };
}) {
  const router = useRouter();

  const [departmentId, setDepartmentId] = useState(initial.departmentId ?? "");
  const [positionId, setPositionId] = useState(initial.positionId ?? "");
  const [reportingManagerId, setReportingManagerId] = useState(initial.reportingManagerId ?? "");
  const [employmentType, setEmploymentType] = useState<EmploymentType>(initial.employmentType);
  const [contractStartDate, setContractStartDate] = useState(initial.contractStartDate ?? "");
  const [contractEndDate, setContractEndDate] = useState(initial.contractEndDate ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [loading, setLoading] = useState(false);

  const availablePositions = useMemo(
    () => positions.filter((position) => position.department_id === departmentId),
    [positions, departmentId],
  );

  function handleDepartmentChange(nextDepartmentId: string) {
    setDepartmentId(nextDepartmentId);
    // A position belongs to exactly one department (FR-ORG-02) — clear
    // the choice if it no longer belongs to the newly selected department
    // rather than silently keeping a mismatched position_id.
    if (!positions.some((p) => p.id === positionId && p.department_id === nextDepartmentId)) {
      setPositionId("");
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaved(false);
    setLoading(true);

    const result = await updateEmployeeOrgInfo(employeeId, {
      departmentId: departmentId || null,
      positionId: positionId || null,
      reportingManagerId: reportingManagerId || null,
      employmentType,
      contractStartDate: contractStartDate || null,
      contractEndDate: contractEndDate || null,
    });

    setLoading(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setSaved(true);
    router.refresh();
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {error && (
        <p className="rounded-lg bg-status-red-bg px-3 py-2 text-sm text-status-red">{error}</p>
      )}
      {saved && !error && (
        <p className="rounded-lg bg-status-green-bg px-3 py-2 text-sm text-status-green">
          Saved.
        </p>
      )}

      <div>
        <Label htmlFor="department">Department</Label>
        <select
          id="department"
          value={departmentId}
          onChange={(e) => handleDepartmentChange(e.target.value)}
          className="h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary"
        >
          <option value="">Not assigned</option>
          {departments.map((department) => (
            <option key={department.id} value={department.id}>
              {department.name}
            </option>
          ))}
        </select>
      </div>

      <div>
        <Label htmlFor="position">Position</Label>
        <select
          id="position"
          value={positionId}
          onChange={(e) => setPositionId(e.target.value)}
          disabled={!departmentId}
          className="h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary disabled:opacity-50"
        >
          <option value="">Not assigned</option>
          {availablePositions.map((position) => (
            <option key={position.id} value={position.id}>
              {position.title}
            </option>
          ))}
        </select>
        {departmentId && availablePositions.length === 0 && (
          <p className="mt-1 text-xs text-muted">
            No positions set up under this department yet.
          </p>
        )}
      </div>

      <div>
        <Label htmlFor="manager">Reporting manager</Label>
        <select
          id="manager"
          value={reportingManagerId}
          onChange={(e) => setReportingManagerId(e.target.value)}
          className="h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary"
        >
          <option value="">None</option>
          {managerCandidates.map((candidate) => (
            <option key={candidate.id} value={candidate.id}>
              {candidate.full_name}
            </option>
          ))}
        </select>
      </div>

      <div>
        <Label htmlFor="employmentType">Employment type</Label>
        <select
          id="employmentType"
          value={employmentType}
          onChange={(e) => setEmploymentType(e.target.value as EmploymentType)}
          className="h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary"
        >
          {EMPLOYMENT_TYPES.map((type) => (
            <option key={type.value} value={type.value}>
              {type.label}
            </option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div>
          <Label htmlFor="contractStart">Contract start (optional)</Label>
          <Input
            id="contractStart"
            type="date"
            value={contractStartDate}
            onChange={(e) => setContractStartDate(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="contractEnd">Contract end (optional)</Label>
          <Input
            id="contractEnd"
            type="date"
            value={contractEndDate}
            onChange={(e) => setContractEndDate(e.target.value)}
          />
        </div>
      </div>

      <Button type="submit" className="w-full" loading={loading}>
        Save
      </Button>
    </form>
  );
}
