"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { updateEmployeeRecord } from "@/lib/org-structure/actions";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { OrgAssignmentFields, type OrgAssignment } from "@/components/admin/org-assignment-fields";
import type { EmploymentType, Role, RowStatus } from "@/lib/types/enums";

const EMPLOYMENT_TYPES: { value: EmploymentType; label: string }[] = [
  { value: "permanent", label: "Permanent" },
  { value: "contract", label: "Contract" },
  { value: "probation", label: "Probation" },
  { value: "intern", label: "Intern" },
];

const ROLE_LABEL: Record<Role, string> = {
  super_admin: "Super admin",
  org_admin: "Org admin",
  hr_admin: "HR admin",
  employee: "Employee",
};

const SELECT_CLASS =
  "h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary disabled:opacity-60";

function todayInNairobi(): string {
  // en-CA formats as YYYY-MM-DD
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi" }).format(new Date());
}

export type EmployeeRecordInitial = {
  fullName: string;
  phone: string | null;
  jobTitle: string | null;
  role: Role;
  workLocationId: string | null;
  baseSalary: number | null;
  status: RowStatus;
  departmentId: string | null;
  positionId: string | null;
  reportingManagerId: string | null;
  employmentType: EmploymentType;
  contractStartDate: string | null;
  contractEndDate: string | null;
};

/**
 * FR-EMP-04..07 — the complete employee edit form. `canChangeRole` mirrors
 * the database rule (only Org Admin / Super Admin may change a role); the
 * field is disabled for HR Admins, and profiles_guard_role_change() is what
 * actually enforces it.
 */
export function EmployeeRecordForm({
  employeeId,
  isSelf,
  canChangeRole,
  departments,
  positions,
  managerCandidates,
  workLocations,
  initial,
}: {
  employeeId: string;
  isSelf: boolean;
  canChangeRole: boolean;
  departments: { id: string; name: string }[];
  positions: { id: string; department_id: string; title: string }[];
  managerCandidates: { id: string; full_name: string }[];
  workLocations: { id: string; name: string }[];
  initial: EmployeeRecordInitial;
}) {
  const router = useRouter();

  const [fullName, setFullName] = useState(initial.fullName);
  const [phone, setPhone] = useState(initial.phone ?? "");
  const [jobTitle, setJobTitle] = useState(initial.jobTitle ?? "");
  const [role, setRole] = useState<Role>(initial.role);
  const [workLocationId, setWorkLocationId] = useState(initial.workLocationId ?? "");
  const [baseSalary, setBaseSalary] = useState(initial.baseSalary != null ? String(initial.baseSalary) : "");
  const [status, setStatus] = useState<RowStatus>(initial.status);
  const [org, setOrg] = useState<OrgAssignment>({
    departmentId: initial.departmentId ?? "",
    positionId: initial.positionId ?? "",
    reportingManagerId: initial.reportingManagerId ?? "",
  });
  const [employmentType, setEmploymentType] = useState<EmploymentType>(initial.employmentType);
  const [contractStartDate, setContractStartDate] = useState(initial.contractStartDate ?? "");
  const [contractEndDate, setContractEndDate] = useState(initial.contractEndDate ?? "");
  const [effectiveDate, setEffectiveDate] = useState(todayInNairobi());
  const [changeNote, setChangeNote] = useState("");

  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [loading, setLoading] = useState(false);

  const departmentChanged = org.departmentId !== (initial.departmentId ?? "");
  const roleEditable = canChangeRole && !isSelf;
  // A legacy/odd current role (e.g. super_admin) must still render as an option.
  const roleOptions: Role[] = Array.from(new Set<Role>(["employee", "hr_admin", "org_admin", initial.role]));

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaved(false);

    const salary = baseSalary.trim() === "" ? null : Number(baseSalary);
    if (salary != null && (!Number.isFinite(salary) || salary < 0)) {
      setError("Enter a valid salary amount.");
      return;
    }
    if (status === "inactive" && initial.status === "active") {
      const ok = window.confirm(
        `Deactivate ${fullName || "this employee"}? They will no longer be able to sign in or clock in.`,
      );
      if (!ok) return;
    }

    setLoading(true);
    const result = await updateEmployeeRecord(employeeId, {
      fullName,
      phone: phone || null,
      jobTitle: jobTitle || null,
      role,
      workLocationId: workLocationId || null,
      baseSalary: salary,
      status,
      departmentId: org.departmentId || null,
      positionId: org.positionId || null,
      reportingManagerId: org.reportingManagerId || null,
      employmentType,
      contractStartDate: contractStartDate || null,
      contractEndDate: contractEndDate || null,
      changeNote: departmentChanged ? changeNote || null : null,
      effectiveDate: departmentChanged ? effectiveDate || null : null,
    });
    setLoading(false);

    if (!result.ok) {
      setError(result.error);
      return;
    }
    setSaved(true);
    setChangeNote("");
    setEffectiveDate(todayInNairobi());
    router.refresh();
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {error && (
        <p role="alert" className="rounded-lg bg-status-red-bg px-3 py-2 text-sm text-status-red">
          {error}
        </p>
      )}
      {saved && !error && (
        <p role="status" className="rounded-lg bg-status-green-bg px-3 py-2 text-sm text-status-green">
          Saved.
        </p>
      )}

      <fieldset className="space-y-4">
        <legend className="mb-1 text-sm font-semibold">Personal</legend>
        <div>
          <Label htmlFor="fullName">Full name</Label>
          <Input id="fullName" required value={fullName} onChange={(e) => setFullName(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="phone">Phone</Label>
          <Input id="phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </div>
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="mb-1 text-sm font-semibold">Employment</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="jobTitle">Job title</Label>
            <Input
              id="jobTitle"
              value={jobTitle}
              onChange={(e) => setJobTitle(e.target.value)}
              placeholder="Defaults to the position"
            />
          </div>
          <div>
            <Label htmlFor="baseSalary">Base monthly salary (KES)</Label>
            <Input
              id="baseSalary"
              type="number"
              min={0}
              step="0.01"
              value={baseSalary}
              onChange={(e) => setBaseSalary(e.target.value)}
              placeholder="Not set"
            />
          </div>
          <div>
            <Label htmlFor="role">Role</Label>
            <select
              id="role"
              value={role}
              onChange={(e) => setRole(e.target.value as Role)}
              disabled={!roleEditable}
              className={SELECT_CLASS}
            >
              {roleOptions.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABEL[r]}
                </option>
              ))}
            </select>
            {!canChangeRole && (
              <p className="mt-1 text-xs text-muted">Only an Org Admin can change roles.</p>
            )}
            {canChangeRole && isSelf && (
              <p className="mt-1 text-xs text-muted">You cannot change your own role.</p>
            )}
          </div>
          <div>
            <Label htmlFor="status">Status</Label>
            <select
              id="status"
              value={status}
              onChange={(e) => setStatus(e.target.value as RowStatus)}
              disabled={isSelf}
              className={SELECT_CLASS}
            >
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
            {isSelf && <p className="mt-1 text-xs text-muted">You cannot deactivate your own account.</p>}
          </div>
          <div className="sm:col-span-2">
            <Label htmlFor="workLocation">Work location</Label>
            <select
              id="workLocation"
              value={workLocationId}
              onChange={(e) => setWorkLocationId(e.target.value)}
              className={SELECT_CLASS}
            >
              <option value="">Not assigned</option>
              {workLocations.map((location) => (
                <option key={location.id} value={location.id}>
                  {location.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="mb-1 text-sm font-semibold">Organization</legend>
        <OrgAssignmentFields
          departments={departments}
          positions={positions}
          managerCandidates={managerCandidates}
          value={org}
          onChange={setOrg}
        />
        {departmentChanged && (
          <div className="space-y-4 rounded-lg border border-border bg-background p-3">
            <p className="text-sm">
              Changing the department moves this employee out of their current department channel and into
              the new one straight away. Past payslips and reports keep the old department.
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="effectiveDate">Effective date</Label>
                <Input
                  id="effectiveDate"
                  type="date"
                  value={effectiveDate}
                  onChange={(e) => setEffectiveDate(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="changeNote">Reason (optional)</Label>
                <Input
                  id="changeNote"
                  value={changeNote}
                  onChange={(e) => setChangeNote(e.target.value)}
                  placeholder="e.g. Covering Ops"
                />
              </div>
            </div>
          </div>
        )}
        <div>
          <Label htmlFor="employmentType">Employment type</Label>
          <select
            id="employmentType"
            value={employmentType}
            onChange={(e) => setEmploymentType(e.target.value as EmploymentType)}
            className={SELECT_CLASS}
          >
            {EMPLOYMENT_TYPES.map((type) => (
              <option key={type.value} value={type.value}>
                {type.label}
              </option>
            ))}
          </select>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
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
      </fieldset>

      <Button type="submit" className="w-full" loading={loading}>
        Save changes
      </Button>
    </form>
  );
}
