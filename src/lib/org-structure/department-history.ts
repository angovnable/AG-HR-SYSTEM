import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/types/database.types";

/**
 * FR-EMP-05 — "department as it was on date X", so reallocating someone
 * never rewrites past reports or payslips.
 *
 * `departmentOnDate` is the TypeScript mirror of the SQL function
 * employee_department_on() (0019_department_unification.sql). Keep the two in
 * step; both are covered by tests (department-history.test.ts /
 * supabase/tests/phase17_departments.test.sql).
 */
export type DepartmentChange = {
  from_department_id: string | null;
  to_department_id: string | null;
  /** "YYYY-MM-DD" — when the move takes effect for reporting. */
  effective_date: string;
  /** ISO timestamp — when it was recorded; breaks ties on the same day. */
  created_at: string;
};

function byEffective(a: DepartmentChange, b: DepartmentChange): number {
  if (a.effective_date !== b.effective_date) return a.effective_date < b.effective_date ? -1 : 1;
  return Date.parse(a.created_at) - Date.parse(b.created_at);
}

/**
 * - latest change effective on/before `date`  -> its target department
 * - else, changes exist but all are later     -> the department before the first change
 * - else (never moved)                        -> the current department
 */
export function departmentOnDate(
  changes: DepartmentChange[],
  currentDepartmentId: string | null,
  date: string,
): string | null {
  if (changes.length === 0) return currentDepartmentId;
  const ordered = [...changes].sort(byEffective);
  let latest: DepartmentChange | undefined;
  for (const change of ordered) {
    if (change.effective_date <= date) latest = change;
    else break;
  }
  return latest ? latest.to_department_id : ordered[0].from_department_id;
}

/** Resolves department ids/names and per-date membership for a whole organization. */
export type DepartmentResolver = {
  nameOf(departmentId: string | null | undefined): string | null;
  /** Department NAME of an employee on a date, or null if unassigned then. */
  nameOn(employeeId: string, currentDepartmentId: string | null, date: string): string | null;
};

export function buildDepartmentResolver(
  departments: { id: string; name: string }[],
  history: (DepartmentChange & { employee_id: string })[],
): DepartmentResolver {
  const names = new Map(departments.map((d) => [d.id, d.name]));
  const byEmployee = new Map<string, DepartmentChange[]>();
  for (const row of history) {
    const list = byEmployee.get(row.employee_id) ?? [];
    list.push(row);
    byEmployee.set(row.employee_id, list);
  }
  const nameOf = (id: string | null | undefined) => (id ? (names.get(id) ?? null) : null);
  return {
    nameOf,
    nameOn: (employeeId, currentDepartmentId, date) =>
      nameOf(departmentOnDate(byEmployee.get(employeeId) ?? [], currentDepartmentId, date)),
  };
}

/**
 * Loads the caller's (RLS-scoped) departments and department history. One
 * small query each — history only has a row per reallocation, so this stays
 * cheap even for a large organization.
 */
export async function loadDepartmentResolver(
  supabase: SupabaseClient<Database>,
): Promise<DepartmentResolver> {
  const [{ data: departments }, { data: history }] = await Promise.all([
    supabase.from("departments").select("id, name"),
    supabase
      .from("employee_department_history")
      .select("employee_id, from_department_id, to_department_id, effective_date, created_at"),
  ]);
  return buildDepartmentResolver(departments ?? [], history ?? []);
}
