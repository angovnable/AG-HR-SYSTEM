import Link from "next/link";
import { UserPlus } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmployeeStatusToggle } from "@/components/admin/employee-status-toggle";
import { EmployeeLocationSelect } from "@/components/admin/employee-location-select";
import { EmployeeSalaryInput } from "@/components/admin/employee-salary-input";
import type { Role, RowStatus } from "@/lib/types/enums";

export default async function EmployeesPage() {
  const profile = await requireProfile();
  requireRole(profile, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();
  // No explicit .eq("organization_id", ...) needed — RLS (profiles_select)
  // already scopes this to the caller's own organization.
  const { data: employees } = await supabase
    .from("profiles")
    .select("id, full_name, email, role, job_title, status, work_location_id, base_salary, departments(name)")
    .order("full_name")
    .returns<
      {
        id: string;
        full_name: string;
        email: string;
        role: Role;
        departments: { name: string } | null;
        job_title: string | null;
        status: RowStatus;
        work_location_id: string | null;
        base_salary: number | null;
      }[]
    >();

  const { data: workLocations } = await supabase
    .from("work_locations")
    .select("id, name")
    .eq("status", "active")
    .order("name");

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Employees</h1>
          <p className="text-sm text-muted">
            {employees?.length ?? 0} account
            {employees?.length === 1 ? "" : "s"} in your organization
          </p>
        </div>
        <Link href="/admin/employees/new">
          <Button className="w-full sm:w-auto">
            <UserPlus size={16} />
            Add employee
          </Button>
        </Link>
      </div>

      {/* Table — md and up */}
      <Card className="hidden overflow-hidden p-0 md:block">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-border bg-background text-left text-xs uppercase text-muted">
              <tr>
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Role</th>
                <th className="px-4 py-3 font-medium">Department</th>
                <th className="px-4 py-3 font-medium">Work location</th>
                <th className="px-4 py-3 font-medium">Base salary</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium" />
                <th className="px-4 py-3 font-medium" />
              </tr>
            </thead>
            <tbody>
              {employees?.map((employee) => (
                <tr key={employee.id} className="border-b border-border last:border-0">
                  <td className="px-4 py-3">
                    <div className="font-medium">{employee.full_name}</div>
                    <div className="text-xs text-muted">{employee.email}</div>
                  </td>
                  <td className="px-4 py-3 capitalize">
                    {employee.role.replace("_", " ")}
                  </td>
                  <td className="px-4 py-3">{employee.departments?.name ?? "—"}</td>
                  <td className="px-4 py-3">
                    <EmployeeLocationSelect
                      employeeId={employee.id}
                      currentLocationId={employee.work_location_id}
                      workLocations={workLocations ?? []}
                    />
                  </td>
                  <td className="px-4 py-3">
                    <EmployeeSalaryInput
                      employeeId={employee.id}
                      currentSalary={employee.base_salary}
                    />
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={
                        employee.status === "active"
                          ? "text-status-green"
                          : "text-status-red"
                      }
                    >
                      {employee.status === "active" ? "Active" : "Inactive"}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <EmployeeStatusToggle
                      employeeId={employee.id}
                      status={employee.status}
                      isSelf={employee.id === profile.id}
                    />
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Link
                      href={`/admin/employees/${employee.id}`}
                      className="text-xs text-primary hover:underline"
                    >
                      Edit
                    </Link>
                  </td>
                </tr>
              ))}
              {employees?.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-muted">
                    No employees yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Card list — below md */}
      <div className="space-y-3 md:hidden">
        {employees?.map((employee) => (
          <Card key={employee.id} className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate font-medium">{employee.full_name}</p>
                <p className="truncate text-xs text-muted">{employee.email}</p>
              </div>
              <span
                className={
                  "shrink-0 text-sm " +
                  (employee.status === "active" ? "text-status-green" : "text-status-red")
                }
              >
                {employee.status === "active" ? "Active" : "Inactive"}
              </span>
            </div>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
              <dt className="text-xs text-muted">Role</dt>
              <dd className="text-right capitalize">{employee.role.replace("_", " ")}</dd>
              <dt className="text-xs text-muted">Department</dt>
              <dd className="text-right">{employee.departments?.name ?? "—"}</dd>
              <dt className="text-xs text-muted">Work location</dt>
              <dd className="text-right">
                <EmployeeLocationSelect
                  employeeId={employee.id}
                  currentLocationId={employee.work_location_id}
                  workLocations={workLocations ?? []}
                />
              </dd>
              <dt className="text-xs text-muted">Base salary</dt>
              <dd className="text-right">
                <EmployeeSalaryInput
                  employeeId={employee.id}
                  currentSalary={employee.base_salary}
                />
              </dd>
            </dl>
            <div className="flex items-center justify-between border-t border-border pt-3">
              <Link
                href={`/admin/employees/${employee.id}`}
                className="text-xs text-primary hover:underline"
              >
                Edit
              </Link>
              <EmployeeStatusToggle
                employeeId={employee.id}
                status={employee.status}
                isSelf={employee.id === profile.id}
              />
            </div>
          </Card>
        ))}
        {employees?.length === 0 && (
          <Card className="py-8 text-center text-muted">No employees yet.</Card>
        )}
      </div>
    </div>
  );
}
