"use client";

import { useMemo } from "react";
import { Label } from "@/components/ui/input";

export type OrgAssignment = {
  departmentId: string;
  positionId: string;
  reportingManagerId: string;
};

const SELECT_CLASS =
  "h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary disabled:opacity-50";

/**
 * FR-EMP-02 — the department / position / reporting-manager pickers, shared
 * by "Add employee" and the employee edit screen so both write the same
 * structured data. A position belongs to exactly one department (FR-ORG-02),
 * so changing the department clears a position that no longer belongs to it.
 */
export function OrgAssignmentFields({
  departments,
  positions,
  managerCandidates,
  value,
  onChange,
  idPrefix = "",
}: {
  departments: { id: string; name: string }[];
  positions: { id: string; department_id: string; title: string }[];
  managerCandidates: { id: string; full_name: string }[];
  value: OrgAssignment;
  onChange: (next: OrgAssignment) => void;
  idPrefix?: string;
}) {
  const availablePositions = useMemo(
    () => positions.filter((position) => position.department_id === value.departmentId),
    [positions, value.departmentId],
  );

  function handleDepartmentChange(departmentId: string) {
    const positionStillValid = positions.some(
      (p) => p.id === value.positionId && p.department_id === departmentId,
    );
    onChange({ ...value, departmentId, positionId: positionStillValid ? value.positionId : "" });
  }

  return (
    <>
      <div>
        <Label htmlFor={`${idPrefix}department`}>Department</Label>
        <select
          id={`${idPrefix}department`}
          value={value.departmentId}
          onChange={(e) => handleDepartmentChange(e.target.value)}
          className={SELECT_CLASS}
        >
          <option value="">Not assigned</option>
          {departments.map((department) => (
            <option key={department.id} value={department.id}>
              {department.name}
            </option>
          ))}
        </select>
        {departments.length === 0 && (
          <p className="mt-1 text-xs text-muted">
            No departments yet — add them under Departments first.
          </p>
        )}
      </div>

      <div>
        <Label htmlFor={`${idPrefix}position`}>Position</Label>
        <select
          id={`${idPrefix}position`}
          value={value.positionId}
          onChange={(e) => onChange({ ...value, positionId: e.target.value })}
          disabled={!value.departmentId}
          className={SELECT_CLASS}
        >
          <option value="">Not assigned</option>
          {availablePositions.map((position) => (
            <option key={position.id} value={position.id}>
              {position.title}
            </option>
          ))}
        </select>
        {value.departmentId && availablePositions.length === 0 && (
          <p className="mt-1 text-xs text-muted">No positions set up under this department yet.</p>
        )}
      </div>

      <div>
        <Label htmlFor={`${idPrefix}manager`}>Reporting manager</Label>
        <select
          id={`${idPrefix}manager`}
          value={value.reportingManagerId}
          onChange={(e) => onChange({ ...value, reportingManagerId: e.target.value })}
          className={SELECT_CLASS}
        >
          <option value="">None</option>
          {managerCandidates.map((candidate) => (
            <option key={candidate.id} value={candidate.id}>
              {candidate.full_name}
            </option>
          ))}
        </select>
      </div>
    </>
  );
}
