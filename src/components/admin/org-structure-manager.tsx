"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  createDepartment,
  createPosition,
  setDepartmentStatus,
  setPositionStatus,
} from "@/lib/org-structure/actions";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import type { RowStatus } from "@/lib/types/enums";

type Department = {
  id: string;
  name: string;
  parent_department_id: string | null;
  status: RowStatus;
};

type Position = {
  id: string;
  department_id: string;
  title: string;
  status: RowStatus;
};

export function OrgStructureManager({
  departments,
  positions,
}: {
  departments: Department[];
  positions: Position[];
}) {
  const router = useRouter();

  const [name, setName] = useState("");
  const [parentId, setParentId] = useState("");
  const [deptError, setDeptError] = useState<string | null>(null);
  const [deptLoading, setDeptLoading] = useState(false);

  const [positionDeptId, setPositionDeptId] = useState(departments[0]?.id ?? "");
  const [title, setTitle] = useState("");
  const [posError, setPosError] = useState<string | null>(null);
  const [posLoading, setPosLoading] = useState(false);

  async function handleCreateDepartment(e: React.FormEvent) {
    e.preventDefault();
    setDeptError(null);
    setDeptLoading(true);

    const result = await createDepartment({
      name,
      parentDepartmentId: parentId || null,
    });

    setDeptLoading(false);
    if (!result.ok) {
      setDeptError(result.error);
      return;
    }
    setName("");
    setParentId("");
    router.refresh();
  }

  async function handleCreatePosition(e: React.FormEvent) {
    e.preventDefault();
    setPosError(null);
    setPosLoading(true);

    const result = await createPosition({ departmentId: positionDeptId, title });

    setPosLoading(false);
    if (!result.ok) {
      setPosError(result.error);
      return;
    }
    setTitle("");
    router.refresh();
  }

  async function toggleDepartment(department: Department) {
    const nextStatus: RowStatus = department.status === "active" ? "inactive" : "active";
    await setDepartmentStatus(department.id, nextStatus);
    router.refresh();
  }

  async function togglePosition(position: Position) {
    const nextStatus: RowStatus = position.status === "active" ? "inactive" : "active";
    await setPositionStatus(position.id, nextStatus);
    router.refresh();
  }

  return (
    <div className="space-y-6">
      <Card className="space-y-3">
        <p className="text-sm font-medium">Departments</p>
        <div className="space-y-2">
          {departments.map((department) => (
            <div key={department.id} className="border-t border-border pt-2 first:border-0 first:pt-0">
              <div className="flex items-center justify-between">
                <div>
                  <span className={department.status === "inactive" ? "text-muted line-through" : ""}>
                    {department.name}
                  </span>
                  {department.parent_department_id && (
                    <span className="ml-2 text-xs text-muted">
                      under{" "}
                      {departments.find((d) => d.id === department.parent_department_id)?.name ??
                        "—"}
                    </span>
                  )}
                </div>
                <Button
                  variant={department.status === "active" ? "secondary" : "primary"}
                  size="md"
                  className="h-8 px-3 text-xs"
                  onClick={() => toggleDepartment(department)}
                >
                  {department.status === "active" ? "Deactivate" : "Reactivate"}
                </Button>
              </div>
              <div className="mt-1 space-y-1 pl-4">
                {positions
                  .filter((position) => position.department_id === department.id)
                  .map((position) => (
                    <div key={position.id} className="flex items-center justify-between text-sm">
                      <span
                        className={
                          "text-muted " + (position.status === "inactive" ? "line-through" : "")
                        }
                      >
                        {position.title}
                      </span>
                      <button
                        type="button"
                        onClick={() => togglePosition(position)}
                        className="text-xs text-primary hover:underline"
                      >
                        {position.status === "active" ? "Deactivate" : "Reactivate"}
                      </button>
                    </div>
                  ))}
              </div>
            </div>
          ))}
          {departments.length === 0 && (
            <p className="text-sm text-muted">No departments yet — add one below.</p>
          )}
        </div>

        <form
          onSubmit={handleCreateDepartment}
          className="flex flex-col gap-3 border-t border-border pt-3 sm:flex-row sm:items-end"
        >
          {deptError && <p className="text-xs text-status-red">{deptError}</p>}
          <div className="flex-1">
            <Label htmlFor="deptName">New department</Label>
            <Input id="deptName" value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="flex-1">
            <Label htmlFor="deptParent">Parent department (optional)</Label>
            <select
              id="deptParent"
              value={parentId}
              onChange={(e) => setParentId(e.target.value)}
              className="h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary"
            >
              <option value="">None — top level</option>
              {departments.map((department) => (
                <option key={department.id} value={department.id}>
                  {department.name}
                </option>
              ))}
            </select>
          </div>
          <Button type="submit" loading={deptLoading}>
            Add department
          </Button>
        </form>
      </Card>

      <Card className="space-y-3">
        <p className="text-sm font-medium">Positions</p>
        <form
          onSubmit={handleCreatePosition}
          className="flex flex-col gap-3 sm:flex-row sm:items-end"
        >
          {posError && <p className="text-xs text-status-red">{posError}</p>}
          <div className="flex-1">
            <Label htmlFor="positionDept">Department</Label>
            <select
              id="positionDept"
              value={positionDeptId}
              onChange={(e) => setPositionDeptId(e.target.value)}
              required
              className="h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary"
            >
              {departments.length === 0 && <option value="">Add a department first</option>}
              {departments.map((department) => (
                <option key={department.id} value={department.id}>
                  {department.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex-1">
            <Label htmlFor="positionTitle">New position title</Label>
            <Input
              id="positionTitle"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
            />
          </div>
          <Button type="submit" loading={posLoading} disabled={departments.length === 0}>
            Add position
          </Button>
        </form>
      </Card>
    </div>
  );
}
