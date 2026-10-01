/**
 * Pure selection logic behind <RecipientPicker /> (FR-MSG-06/07), kept out of
 * the component so it is unit-testable. Reused by Phase 20 (award a bonus to
 * several employees).
 *
 * Selecting a department is a SNAPSHOT: it adds the department's members at
 * that moment. People who join the department later are not included — unlike
 * a department channel, whose membership is live.
 */
export type Recipient = {
  id: string;
  full_name: string;
  job_title?: string | null;
  role: string;
  department_id: string | null;
  work_location_id: string | null;
};

export type RecipientFilter = { query: string; locationId: string; role: string };

export const MAX_RECIPIENTS = 200;

/** Case-insensitive match on name / job title / department name, AND-ed with location and role. */
export function filterRecipients(
  recipients: Recipient[],
  filter: RecipientFilter,
  departmentNames: Map<string, string> = new Map(),
): Recipient[] {
  const q = filter.query.trim().toLowerCase();
  return recipients.filter((r) => {
    if (filter.locationId && r.work_location_id !== filter.locationId) return false;
    if (filter.role && r.role !== filter.role) return false;
    if (!q) return true;
    const dept = r.department_id ? (departmentNames.get(r.department_id) ?? "") : "";
    return [r.full_name, r.job_title ?? "", dept].some((v) => v.toLowerCase().includes(q));
  });
}

export function toggleOne(selected: string[], id: string): string[] {
  return selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id];
}

/** Adds every id not already selected, keeping existing order. */
export function addAll(selected: string[], ids: string[]): string[] {
  const have = new Set(selected);
  return [...selected, ...ids.filter((id) => !have.has(id))];
}

export function removeAll(selected: string[], ids: string[]): string[] {
  const drop = new Set(ids);
  return selected.filter((id) => !drop.has(id));
}

export type DepartmentState = "none" | "some" | "all";

export function membersOf(recipients: Recipient[], departmentId: string): string[] {
  return recipients.filter((r) => r.department_id === departmentId).map((r) => r.id);
}

export function departmentState(selected: string[], recipients: Recipient[], departmentId: string): DepartmentState {
  const members = membersOf(recipients, departmentId);
  if (members.length === 0) return "none";
  const have = new Set(selected);
  const count = members.filter((id) => have.has(id)).length;
  return count === 0 ? "none" : count === members.length ? "all" : "some";
}

/** All selected -> deselect the whole department; otherwise select all of it. */
export function toggleDepartment(selected: string[], recipients: Recipient[], departmentId: string): string[] {
  const members = membersOf(recipients, departmentId);
  return departmentState(selected, recipients, departmentId) === "all"
    ? removeAll(selected, members)
    : addAll(selected, members);
}

/**
 * Short human summary stored in the audit log, e.g.
 * "Departments: Sales, Ops; 3 others" or "5 individually".
 */
export function describeSelection(
  selected: string[],
  recipients: Recipient[],
  departments: { id: string; name: string }[],
): string {
  const full = departments.filter((d) => departmentState(selected, recipients, d.id) === "all");
  const covered = new Set(full.flatMap((d) => membersOf(recipients, d.id)));
  const others = selected.filter((id) => !covered.has(id)).length;
  const parts: string[] = [];
  if (full.length > 0) parts.push(`Departments: ${full.map((d) => d.name).join(", ")}`);
  if (others > 0) parts.push(full.length > 0 ? `${others} others` : `${others} individually`);
  return parts.join("; ");
}
