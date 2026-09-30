"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createEmployee } from "@/lib/auth/actions";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { OrgAssignmentFields, type OrgAssignment } from "@/components/admin/org-assignment-fields";
import type { Role } from "@/lib/types/enums";

export function CreateEmployeeForm({
  creatableRoles,
  workLocations,
  departments,
  positions,
  managerCandidates,
}: {
  creatableRoles: Extract<Role, "employee" | "hr_admin" | "org_admin">[];
  workLocations: { id: string; name: string }[];
  departments: { id: string; name: string }[];
  positions: { id: string; department_id: string; title: string }[];
  managerCandidates: { id: string; full_name: string }[];
}) {
  const router = useRouter();
  const [fullName, setFullName] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [org, setOrg] = useState<OrgAssignment>({ departmentId: "", positionId: "", reportingManagerId: "" });
  const [jobTitle, setJobTitle] = useState("");
  const [role, setRole] = useState<Role>(creatableRoles[0] ?? "employee");
  const [workLocationId, setWorkLocationId] = useState("");
  const [baseSalary, setBaseSalary] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<{
    temporaryPassword: string;
  } | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const outcome = await createEmployee({
      fullName,
      username,
      email,
      departmentId: org.departmentId || null,
      positionId: org.positionId || null,
      reportingManagerId: org.reportingManagerId || null,
      jobTitle,
      role: role as Extract<Role, "employee" | "hr_admin" | "org_admin">,
      workLocationId: workLocationId || null,
      baseSalary: baseSalary ? parseFloat(baseSalary) : null,
    });

    setLoading(false);
    if (!outcome.ok) {
      setError(outcome.error);
      return;
    }
    setResult({ temporaryPassword: outcome.temporaryPassword });
  }

  if (result) {
    return (
      <Card className="space-y-4">
        <p className="text-sm font-medium text-status-green">
          Account created for {fullName}.
        </p>
        <div>
          <p className="text-sm text-muted">Temporary password</p>
          <p className="mt-1 rounded-lg bg-background px-3 py-2 font-mono text-sm">
            {result.temporaryPassword}
          </p>
          <p className="mt-2 text-xs text-muted">
            No email provider is connected yet (see README), so this
            wasn&apos;t emailed automatically — share it with {fullName}{" "}
            directly. They&apos;ll be required to change it on first login.
          </p>
        </div>
        <Button onClick={() => router.push("/admin/employees")}>
          Back to employees
        </Button>
      </Card>
    );
  }

  return (
    <Card>
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <p className="rounded-lg bg-status-red-bg px-3 py-2 text-sm text-status-red">
            {error}
          </p>
        )}
        <div>
          <Label htmlFor="fullName">Full name</Label>
          <Input
            id="fullName"
            required
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
          />
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <Label htmlFor="username">Username</Label>
            <Input
              id="username"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
        </div>
        <OrgAssignmentFields
          idPrefix="new-"
          departments={departments}
          positions={positions}
          managerCandidates={managerCandidates}
          value={org}
          onChange={setOrg}
        />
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
          <Label htmlFor="baseSalary">Base monthly salary (KES, optional)</Label>
          <Input
            id="baseSalary"
            type="number"
            min={0}
            step="0.01"
            value={baseSalary}
            onChange={(e) => setBaseSalary(e.target.value)}
            placeholder="Can be set later"
          />
        </div>
        {creatableRoles.length > 1 && (
          <div>
            <Label htmlFor="role">Role</Label>
            <select
              id="role"
              value={role}
              onChange={(e) => setRole(e.target.value as Role)}
              className="h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary"
            >
              {creatableRoles.map((r) => (
                <option key={r} value={r}>
                  {r.replace("_", " ")}
                </option>
              ))}
            </select>
          </div>
        )}
        <div>
          <Label htmlFor="workLocation">Work location</Label>
          <select
            id="workLocation"
            value={workLocationId}
            onChange={(e) => setWorkLocationId(e.target.value)}
            className="h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary"
          >
            <option value="">Not assigned yet</option>
            {workLocations.map((location) => (
              <option key={location.id} value={location.id}>
                {location.name}
              </option>
            ))}
          </select>
          {workLocations.length === 0 && (
            <p className="mt-1 text-xs text-muted">
              No work locations set up yet — add one first if this employee
              needs to clock in.
            </p>
          )}
        </div>
        <Button type="submit" className="w-full" loading={loading}>
          Create account
        </Button>
      </form>
    </Card>
  );
}
