import type { Role } from "@/lib/types/enums";

/**
 * Who may reset whose password (admin-regenerated temporary password).
 * Mirrors the create-employee rule (FR-AUTH-09): an HR Administrator handles
 * Employees only; an Org Admin handles Employees and HR Administrators in their
 * own organization; only the Super Admin can reset an Org Admin (or another
 * Super Admin); an Employee can reset nobody. Resetting your OWN password is
 * not allowed here — that is the normal change-password flow — and is checked
 * separately by the action.
 *
 * Kept out of actions.ts because a "use server" file may only export async
 * functions.
 */
export function canResetPassword(requesterRole: Role, targetRole: Role): boolean {
  if (requesterRole === "super_admin") return true;
  if (requesterRole === "org_admin") return targetRole === "employee" || targetRole === "hr_admin";
  if (requesterRole === "hr_admin") return targetRole === "employee";
  return false;
}
