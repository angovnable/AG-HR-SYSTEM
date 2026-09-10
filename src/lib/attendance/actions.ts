"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import type { RowStatus } from "@/lib/types/database.types";

type ActionResult = { ok: true } | { ok: false; error: string };

/** FR-ATT-01 — Admin defines a work location (coordinates + radius). */
export async function createWorkLocation(input: {
  name: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  startTime: string; // "HH:MM"
  gracePeriodMinutes: number;
}): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();
  const { error } = await supabase.from("work_locations").insert({
    organization_id: requester.organization_id,
    name: input.name,
    latitude: input.latitude,
    longitude: input.longitude,
    radius_meters: input.radiusMeters,
    start_time: input.startTime,
    grace_period_minutes: input.gracePeriodMinutes,
  });

  if (error) return { ok: false, error: error.message };
  revalidatePath("/admin/locations");
  return { ok: true };
}

/** Deactivate/reactivate a work location — same soft-delete pattern as employees. */
export async function setWorkLocationStatus(
  locationId: string,
  status: RowStatus,
): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();
  const { error } = await supabase
    .from("work_locations")
    .update({ status })
    .eq("id", locationId);

  if (error) return { ok: false, error: error.message };
  revalidatePath("/admin/locations");
  return { ok: true };
}

/** Assigns (or reassigns) which work location an employee clocks in at. */
export async function assignEmployeeLocation(
  employeeId: string,
  workLocationId: string | null,
): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();
  const { error } = await supabase
    .from("profiles")
    .update({ work_location_id: workLocationId })
    .eq("id", employeeId);

  if (error) return { ok: false, error: error.message };
  revalidatePath("/admin/employees");
  return { ok: true };
}

/**
 * FR-ATT-07 — manual override of an attendance record (e.g. GPS/device
 * failure). Writes attendance_days directly (RLS allows org_staff there)
 * and logs the override to audit_log in the same action, since FR-ATT-07
 * requires both the reason and the admin's identity to be recorded.
 */
export async function overrideAttendanceDay(input: {
  employeeId: string;
  workDate: string; // "YYYY-MM-DD"
  status: "on_time" | "late" | "absent";
  reason: string;
}): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  if (!input.reason.trim()) {
    return { ok: false, error: "An override reason is required." };
  }

  const supabase = await createClient();

  const { data: existing } = await supabase
    .from("attendance_days")
    .select("id, status")
    .eq("employee_id", input.employeeId)
    .eq("work_date", input.workDate)
    .maybeSingle();

  const { data: upserted, error } = await supabase
    .from("attendance_days")
    .upsert(
      {
        organization_id: requester.organization_id,
        employee_id: input.employeeId,
        work_date: input.workDate,
        status: input.status,
        is_manual_override: true,
        override_reason: input.reason,
        override_by: requester.id,
      },
      { onConflict: "employee_id,work_date" },
    )
    .select("id")
    .single();

  if (error || !upserted) {
    return { ok: false, error: error?.message ?? "Failed to save the override." };
  }

  await supabase.from("audit_log").insert({
    organization_id: requester.organization_id,
    actor_id: requester.id,
    action: "attendance_override",
    target_table: "attendance_days",
    target_id: upserted.id,
    reason: input.reason,
    metadata: {
      employee_id: input.employeeId,
      work_date: input.workDate,
      previous_status: existing?.status ?? null,
      new_status: input.status,
    },
  });

  revalidatePath("/admin");
  revalidatePath(`/admin/employees/${input.employeeId}`);
  return { ok: true };
}
