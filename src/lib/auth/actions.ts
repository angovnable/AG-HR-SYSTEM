"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import { getCurrentProfile, requireProfile, requireRole } from "@/lib/auth/session";
import { generateTemporaryPassword } from "@/lib/auth/temp-password";
import { sendTemporaryPasswordEmail } from "@/lib/auth/send-temp-password-email";
import { canResetPassword } from "@/lib/auth/password-reset-rules";
import type { EmploymentType, Role } from "@/lib/types/enums";

type ActionResult =
  | { ok: true; temporaryPassword: string }
  | { ok: false; error: string };

/**
 * FR-AUTH-01/02 — Admin creates a single employee account. Deliberately a
 * single reusable function (not inlined in the form handler) so the
 * planned future bulk-CSV-import flow can call the same function per row
 * instead of duplicating this logic — see Development Guide, Phase 1.
 */
export async function createEmployee(input: {
  fullName: string;
  username: string;
  email: string;
  /** FR-EMP-02: structured org placement — the same pickers as the edit screen. */
  departmentId?: string | null;
  positionId?: string | null;
  reportingManagerId?: string | null;
  employmentType?: EmploymentType;
  contractStartDate?: string | null;
  contractEndDate?: string | null;
  jobTitle?: string;
  role: Extract<Role, "employee" | "hr_admin" | "org_admin">;
  workLocationId?: string | null;
  baseSalary?: number | null;
}): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  // FR-AUTH-09: HR Administrator is the narrower role — Employee accounts
  // only. Org Admin has full authority within their own organization,
  // including provisioning further HR Admin/Org Admin accounts. (This is
  // an interpretation of "at the Client's discretion" in FR-AUTH-09 —
  // confirm with the client before Phase 1 sign-off; easy to loosen or
  // tighten, it's just this one check.)
  const creatableRoles: Role[] =
    requester.role === "hr_admin"
      ? ["employee"]
      : ["employee", "hr_admin", "org_admin"];
  if (!creatableRoles.includes(input.role)) {
    return {
      ok: false,
      error: `Your role cannot create a ${input.role.replace("_", " ")} account.`,
    };
  }

  // HR Admin and Org Admin may only create within their own organization.
  // Super Admin creating a same-org employee isn't a Phase 1 use case
  // (Super Admin's own org is the internal AG Tech Hub org), so this
  // function always scopes to the requester's own org.
  const organizationId = requester.organization_id;

  // The insert below uses the service-role client (RLS bypassed), so the
  // org-structure references must be validated here with the requester's own
  // RLS-scoped client: same organization, active, position within department.
  const scoped = await createClient();
  let positionTitle: string | null = null;
  if (input.departmentId) {
    const { data: department } = await scoped
      .from("departments")
      .select("id")
      .eq("id", input.departmentId)
      .eq("organization_id", organizationId)
      .eq("status", "active")
      .maybeSingle();
    if (!department) return { ok: false, error: "Choose an active department from your organization." };
  }
  if (input.positionId) {
    const { data: position } = await scoped
      .from("positions")
      .select("id, title, department_id")
      .eq("id", input.positionId)
      .eq("organization_id", organizationId)
      .eq("status", "active")
      .maybeSingle();
    if (!position || position.department_id !== input.departmentId) {
      return { ok: false, error: "The chosen position does not belong to the chosen department." };
    }
    positionTitle = position.title;
  }
  if (input.reportingManagerId) {
    const { data: manager } = await scoped
      .from("profiles")
      .select("id")
      .eq("id", input.reportingManagerId)
      .eq("organization_id", organizationId)
      .eq("status", "active")
      .maybeSingle();
    if (!manager) return { ok: false, error: "Choose an active manager from your organization." };
  }
  if (
    input.contractStartDate && input.contractEndDate &&
    input.contractEndDate < input.contractStartDate
  ) {
    return { ok: false, error: "Contract end cannot be before contract start." };
  }

  const temporaryPassword = generateTemporaryPassword();
  const admin = createAdminClient();

  const { data: created, error: createUserError } =
    await admin.auth.admin.createUser({
      email: input.email,
      password: temporaryPassword,
      email_confirm: true,
    });

  if (createUserError || !created.user) {
    return {
      ok: false,
      error: createUserError?.message ?? "Failed to create the auth account.",
    };
  }

  const { error: profileError } = await admin.from("profiles").insert({
    id: created.user.id,
    organization_id: organizationId,
    role: input.role,
    full_name: input.fullName,
    username: input.username,
    email: input.email,
    department_id: input.departmentId || null,
    position_id: input.positionId || null,
    reporting_manager_id: input.reportingManagerId || null,
    employment_type: input.employmentType ?? "permanent",
    contract_start_date: input.contractStartDate || null,
    contract_end_date: input.contractEndDate || null,
    job_title: input.jobTitle || positionTitle,
    work_location_id: input.workLocationId || null,
    base_salary: input.baseSalary ?? null,
  });

  if (profileError) {
    // Roll back the orphaned auth user so a failed profile insert (e.g.
    // duplicate username) doesn't leave an unusable auth-only account.
    await admin.auth.admin.deleteUser(created.user.id);
    return { ok: false, error: profileError.message };
  }

  await sendTemporaryPasswordEmail({
    to: input.email,
    fullName: input.fullName,
    temporaryPassword,
  });

  revalidatePath("/admin/employees");
  return { ok: true, temporaryPassword };
}

/**
 * FR-AUTH-08 — Super Admin's minimal capability: create a new Organization
 * and its first Org Admin in one step. (Full platform-owner dashboard is
 * Phase 8, out of scope here.)
 */
export async function createOrganizationWithAdmin(input: {
  organizationName: string;
  fullName: string;
  username: string;
  email: string;
}): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["super_admin"]);

  const admin = createAdminClient();

  const { data: org, error: orgError } = await admin
    .from("organizations")
    .insert({ name: input.organizationName })
    .select()
    .single();

  if (orgError || !org) {
    return { ok: false, error: orgError?.message ?? "Failed to create the organization." };
  }

  const temporaryPassword = generateTemporaryPassword();
  const { data: created, error: createUserError } =
    await admin.auth.admin.createUser({
      email: input.email,
      password: temporaryPassword,
      email_confirm: true,
    });

  if (createUserError || !created.user) {
    await admin.from("organizations").delete().eq("id", org.id);
    return {
      ok: false,
      error: createUserError?.message ?? "Failed to create the auth account.",
    };
  }

  const { error: profileError } = await admin.from("profiles").insert({
    id: created.user.id,
    organization_id: org.id,
    role: "org_admin",
    full_name: input.fullName,
    username: input.username,
    email: input.email,
  });

  if (profileError) {
    await admin.auth.admin.deleteUser(created.user.id);
    await admin.from("organizations").delete().eq("id", org.id);
    return { ok: false, error: profileError.message };
  }

  await sendTemporaryPasswordEmail({
    to: input.email,
    fullName: input.fullName,
    temporaryPassword,
  });

  revalidatePath("/super-admin/organizations");
  return { ok: true, temporaryPassword };
}

/**
 * FR-AUTH-06 — deactivate/reactivate. Always a status flip, never a row
 * delete: attendance/payroll history must keep referencing this profile id.
 */
export async function setEmployeeStatus(
  employeeId: string,
  status: "active" | "inactive",
): Promise<{ ok: true } | { ok: false; error: string }> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  if (employeeId === requester.id) {
    return { ok: false, error: "You cannot deactivate your own account." };
  }

  // Regular server client, not the admin client: RLS (organization_id +
  // is_org_staff()) is what actually enforces "only within your own org"
  // here, so this update goes through the same policy an employee's own
  // self-update does — just with a different row and a different column.
  const supabase = await createClient();
  const { error } = await supabase
    .from("profiles")
    .update({ status })
    .eq("id", employeeId);

  if (error) return { ok: false, error: error.message };

  revalidatePath("/admin/employees");
  return { ok: true };
}

/**
 * Admin-regenerated password. Generates a fresh temporary password in exactly
 * the same format as the one given at account creation (FR-AUTH-02), sets it on
 * the auth account, and flags the profile must_change_password so the employee
 * is forced to choose their own password at next sign-in (FR-AUTH-03) — any
 * session they already have is also sent to /change-password on its next page
 * load, because requireProfile() checks that flag.
 *
 * The new password is returned ONCE, to the admin who asked for it, to hand to
 * the employee (no email provider is connected yet — see
 * send-temp-password-email.ts; once one is, the email goes out from here
 * automatically and the on-screen copy can be dropped). It is never stored.
 * Everything privileged happens server-side with the service-role client after
 * the permission checks below, and every reset is written to the audit log.
 */
export async function resetEmployeePassword(
  employeeId: string,
): Promise<
  | { ok: true; temporaryPassword: string; emailed: boolean; fullName: string }
  | { ok: false; error: string }
> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  if (employeeId === requester.id) {
    return { ok: false, error: "Use Change password to change your own password." };
  }

  // Read the target with the requester's own RLS-scoped client: an admin can
  // only ever see profiles in their own organization (Super Admin: all), so a
  // forged id from another organization simply comes back empty.
  const scoped = await createClient();
  const { data: target } = await scoped
    .from("profiles")
    .select("id, organization_id, full_name, email, role, status")
    .eq("id", employeeId)
    .maybeSingle<{
      id: string;
      organization_id: string;
      full_name: string;
      email: string;
      role: Role;
      status: "active" | "inactive";
    }>();

  if (!target) return { ok: false, error: "Employee not found." };
  if (requester.role !== "super_admin" && target.organization_id !== requester.organization_id) {
    return { ok: false, error: "Employee not found." };
  }
  if (!canResetPassword(requester.role, target.role)) {
    return { ok: false, error: `Your role cannot reset a ${target.role.replace("_", " ")} password.` };
  }
  if (target.status !== "active") {
    return { ok: false, error: "This account is deactivated. Reactivate it before resetting the password." };
  }

  const admin = createAdminClient();

  // Flag first: if the password update below failed, the worst outcome is an
  // unnecessary "choose a new password" prompt — never an account that keeps a
  // password the admin believed they had replaced.
  const { error: flagError } = await admin
    .from("profiles")
    .update({ must_change_password: true })
    .eq("id", target.id);
  if (flagError) return { ok: false, error: flagError.message };

  const temporaryPassword = generateTemporaryPassword();
  const { error: passwordError } = await admin.auth.admin.updateUserById(target.id, {
    password: temporaryPassword,
  });
  if (passwordError) return { ok: false, error: passwordError.message };

  // Audit trail (who reset whose password, when) — never the password itself.
  await admin.from("audit_log").insert({
    organization_id: target.organization_id,
    actor_id: requester.id,
    action: "password_reset",
    target_table: "profiles",
    target_id: target.id,
    metadata: { target_role: target.role },
  });

  const { sent } = await sendTemporaryPasswordEmail({
    to: target.email,
    fullName: target.full_name,
    temporaryPassword,
  });

  revalidatePath(`/admin/employees/${target.id}`);
  return { ok: true, temporaryPassword, emailed: sent, fullName: target.full_name };
}

/**
 * FR-AUTH-04 — first-login profile completion. Deliberately uses
 * getCurrentProfile(), not requireProfile(): requireProfile() would
 * redirect back to this same page because profile_completed is still
 * false at the moment this action runs — that's the condition this
 * action exists to clear.
 */
export async function completeProfile(input: {
  phone: string;
  nextOfKinName: string;
  nextOfKinPhone: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const requester = await getCurrentProfile();
  if (!requester) redirect("/login");

  const supabase = await createClient();
  const { error } = await supabase
    .from("profiles")
    .update({
      phone: input.phone,
      next_of_kin_name: input.nextOfKinName,
      next_of_kin_phone: input.nextOfKinPhone,
      profile_completed: true,
    })
    .eq("id", requester.id);

  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

/**
 * Clears must_change_password after the employee sets a new password on
 * /change-password. Same reasoning as completeProfile above for why this
 * uses getCurrentProfile() rather than requireProfile().
 */
export async function confirmPasswordChanged(): Promise<
  { ok: true } | { ok: false; error: string }
> {
  const requester = await getCurrentProfile();
  if (!requester) redirect("/login");

  const supabase = await createClient();
  const { error } = await supabase
    .from("profiles")
    .update({ must_change_password: false })
    .eq("id", requester.id);

  if (error) return { ok: false, error: error.message };
  return { ok: true };
}
