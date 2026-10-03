"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { nairobiToday } from "@/lib/payroll/period";

type ActionResult = { ok: true; warning?: string } | { ok: false; error: string };

/** FR-LV-01 — Employee submits a leave request. */
export async function submitLeaveRequest(input: {
  leaveTypeId: string;
  startDate: string;
  endDate: string;
  reason: string;
}): Promise<ActionResult> {
  const requester = await requireProfile();

  if (!input.reason.trim()) {
    return { ok: false, error: "Please give a reason for the request." };
  }
  if (input.endDate < input.startDate) {
    return { ok: false, error: "End date can't be before the start date." };
  }

  const supabase = await createClient();
  const { error } = await supabase.from("leave_requests").insert({
    organization_id: requester.organization_id,
    employee_id: requester.id,
    leave_type_id: input.leaveTypeId,
    start_date: input.startDate,
    end_date: input.endDate,
    reason: input.reason,
  });

  if (error) return { ok: false, error: error.message };
  revalidatePath("/me/leave");
  return { ok: true };
}

/** FR-LV-04 — Employee cancels their own still-pending request. */
export async function cancelLeaveRequest(requestId: string): Promise<ActionResult> {
  const requester = await requireProfile();

  const supabase = await createClient();
  const { error } = await supabase
    .from("leave_requests")
    .update({ status: "cancelled" })
    .eq("id", requestId)
    .eq("employee_id", requester.id);
  // The leave_requests_guard_employee_update trigger is what actually
  // enforces "only if still pending" — this query's own .eq() filters
  // are just belt-and-suspenders, not the real access control.

  if (error) return { ok: false, error: error.message };
  revalidatePath("/me/leave");
  return { ok: true };
}

/**
 * FR-LV-03 — Admin approves or rejects, with an optional comment.
 *
 * On approval, also does the retroactive half of FR-LV-05: for any date
 * in the approved range that's today-or-earlier (i.e. could already have
 * run through day-close), mark that day's attendance as 'on_leave' and
 * reverse any deduction already applied. Future dates need no special
 * handling here — run_day_close() itself checks for approved leave
 * before ever marking a future day absent.
 */
export async function reviewLeaveRequest(input: {
  requestId: string;
  decision: "approved" | "rejected";
  comment?: string;
}): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();

  const { data: leaveRequest, error: fetchError } = await supabase
    .from("leave_requests")
    .select("id, employee_id, start_date, end_date, status")
    .eq("id", input.requestId)
    .single();

  if (fetchError || !leaveRequest) {
    return { ok: false, error: "Leave request not found." };
  }
  if (leaveRequest.status !== "pending") {
    return { ok: false, error: "This request has already been reviewed." };
  }

  const { error: updateError } = await supabase
    .from("leave_requests")
    .update({
      status: input.decision,
      admin_comment: input.comment || null,
      reviewed_by: requester.id,
      reviewed_at: new Date().toISOString(),
    })
    .eq("id", input.requestId);

  if (updateError) return { ok: false, error: updateError.message };

  let warning: string | undefined;
  if (input.decision === "approved") {
    const { blockedDates } = await applyRetroactiveLeaveExemption({
      employeeId: leaveRequest.employee_id,
      startDate: leaveRequest.start_date,
      endDate: leaveRequest.end_date,
      organizationId: requester.organization_id,
      actorId: requester.id,
    });
    if (blockedDates.length > 0) {
      warning =
        `Leave approved, but deductions on ${blockedDates.join(", ")} are in a closed pay period and were not reversed. ` +
        "Reopen the period on the Payroll page, then reverse them.";
    }
  }

  revalidatePath("/admin/leave");
  revalidatePath("/me/leave");
  return { ok: true, warning };
}

/**
 * Bulk counterpart to reviewLeaveRequest (Heuristic 7 — Flexibility and
 * efficiency of use). Reuses the same per-request logic — role check,
 * pending-only guard, retroactive exemption on approval — so a bulk
 * approve behaves identically to approving each request one at a time.
 * No shared comment: bulk is for routine, uncontested requests; anything
 * that needs a comment should be reviewed individually.
 */
export async function bulkReviewLeaveRequests(input: {
  requestIds: string[];
  decision: "approved" | "rejected";
}): Promise<{ ok: true; warning?: string } | { ok: false; error: string; failedIds: string[] }> {
  const failedIds: string[] = [];
  const warnings: string[] = [];

  for (const requestId of input.requestIds) {
    const result = await reviewLeaveRequest({ requestId, decision: input.decision });
    if (!result.ok) failedIds.push(requestId);
    else if (result.warning) warnings.push(result.warning);
  }

  if (failedIds.length > 0) {
    return {
      ok: false,
      error:
        failedIds.length === input.requestIds.length
          ? "None of the selected requests could be updated — they may have already been reviewed."
          : `${failedIds.length} of ${input.requestIds.length} selected request(s) couldn't be updated — they may have already been reviewed.`,
      failedIds,
    };
  }

  return { ok: true, warning: warnings.length > 0 ? warnings.join("\n\n") : undefined };
}

async function applyRetroactiveLeaveExemption(params: {
  employeeId: string;
  startDate: string;
  endDate: string;
  organizationId: string;
  actorId: string;
}): Promise<{ blockedDates: string[] }> {
  const supabase = await createClient();
  const blockedDates: string[] = [];
  // Nairobi "today" (Phase 19) — not the server's UTC clock.
  const today = nairobiToday();
  const end = params.endDate < today ? params.endDate : today;
  if (params.startDate > end) return { blockedDates }; // entire range is in the future — nothing to fix retroactively

  for (
    let d = new Date(params.startDate + "T00:00:00Z");
    d.toISOString().slice(0, 10) <= end;
    d.setUTCDate(d.getUTCDate() + 1)
  ) {
    const workDate = d.toISOString().slice(0, 10);

    const { data: existingDay } = await supabase
      .from("attendance_days")
      .select("id, status")
      .eq("employee_id", params.employeeId)
      .eq("work_date", workDate)
      .maybeSingle();

    if (existingDay && existingDay.status === "on_leave") continue; // already correct

    if (existingDay) {
      await supabase.from("attendance_days").update({ status: "on_leave" }).eq("id", existingDay.id);
    } else {
      await supabase.from("attendance_days").insert({
        organization_id: params.organizationId,
        employee_id: params.employeeId,
        work_date: workDate,
        status: "on_leave",
      });
    }

    const { data: existingDeduction } = await supabase
      .from("deductions")
      .select("id, amount, deduction_type")
      .eq("employee_id", params.employeeId)
      .eq("work_date", workDate)
      .eq("is_reversed", false)
      .in("deduction_type", ["late", "absent"])
      .maybeSingle();

    if (existingDeduction) {
      const { error: reverseError } = await supabase
        .from("deductions")
        .update({
          is_reversed: true,
          reversed_reason: "Approved leave",
          reversed_by: params.actorId,
          reversed_at: new Date().toISOString(),
        })
        .eq("id", existingDeduction.id);

      if (reverseError) {
        // Phase 19: the deduction sits in a closed pay period (the guard
        // trigger refuses the reversal). Report it instead of silently
        // leaving the employee charged for a day of approved leave.
        blockedDates.push(workDate);
        continue;
      }

      await supabase.from("audit_log").insert({
        organization_id: params.organizationId,
        actor_id: params.actorId,
        action: "leave_retroactive_exemption",
        target_table: "deductions",
        target_id: existingDeduction.id,
        reason: "Approved leave",
        metadata: { employee_id: params.employeeId, work_date: workDate, amount: existingDeduction.amount },
      });
    }
  }
  return { blockedDates };
}

/** Admin adds/edits a leave type and its annual entitlement. */
export async function createLeaveType(input: {
  name: string;
  annualEntitlementDays: number;
  /** Phase 25: "no limit" (e.g. unpaid leave) — never blocked by the balance guard. */
  isUnlimited?: boolean;
}): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  if (!input.name.trim()) return { ok: false, error: "Name is required." };

  const supabase = await createClient();
  const { error } = await supabase.from("leave_types").insert({
    organization_id: requester.organization_id,
    name: input.name,
    annual_entitlement_days: input.isUnlimited ? 0 : input.annualEntitlementDays,
    is_unlimited: Boolean(input.isUnlimited),
  });

  if (error) return { ok: false, error: error.message };
  revalidatePath("/admin/settings");
  return { ok: true };
}
