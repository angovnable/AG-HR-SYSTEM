"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { nairobiLocalToIso, normalizeClockTime, validateOvertimeSettings } from "@/lib/overtime/calc";

/**
 * Phase 30 (FR-OTM-03 .. FR-OTM-10) — admin writes for overtime.
 *
 * Every write goes through a SECURITY DEFINER function (0031) that checks the
 * caller administers the same organisation, validates, writes the change and
 * appends the audit_log entry in one transaction. There is no client write
 * policy on overtime_records, so a direct table write is impossible.
 */

type ActionResult = { ok: true } | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ADMIN_ROLES = ["org_admin", "hr_admin", "super_admin"] as const;

function refresh() {
  revalidatePath("/admin/overtime");
  revalidatePath("/admin/payroll");
  revalidatePath("/me/payslip");
  revalidatePath("/me");
}

export type ApproveFacts = { amount: number; paidMinutes: number; capped: boolean; payPeriod: string };

/**
 * Approve a completed record. `correctedEnd` is a Nairobi `datetime-local`
 * value ("2026-03-10T22:30"); it is required when the record has no
 * clock-out, and a reason is required whenever it is given.
 */
export async function approveOvertime(input: {
  recordId: string;
  correctedEnd?: string;
  reason?: string;
}): Promise<{ ok: true; facts: ApproveFacts } | { ok: false; error: string }> {
  const requester = await requireProfile();
  requireRole(requester, [...ADMIN_ROLES]);
  if (!UUID.test(input.recordId)) return { ok: false, error: "Invalid overtime record." };

  let endIso: string | null = null;
  if (input.correctedEnd && input.correctedEnd.trim() !== "") {
    endIso = nairobiLocalToIso(input.correctedEnd);
    if (!endIso) return { ok: false, error: "Enter a valid end date and time." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("approve_overtime", {
    p_record: input.recordId,
    p_end_at: endIso,
    p_reason: input.reason?.trim() || null,
  });
  if (error) return { ok: false, error: error.message };

  const j = (data ?? {}) as Record<string, unknown>;
  refresh();
  return {
    ok: true,
    facts: {
      amount: Number(j.amount ?? 0),
      paidMinutes: Number(j.paid_minutes ?? 0),
      capped: j.capped === true,
      payPeriod: String(j.pay_period ?? ""),
    },
  };
}

export async function rejectOvertime(recordId: string, reason: string): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, [...ADMIN_ROLES]);
  if (!UUID.test(recordId)) return { ok: false, error: "Invalid overtime record." };
  if (!reason.trim()) return { ok: false, error: "A reason is required — the employee is told it." };

  const supabase = await createClient();
  const { error } = await supabase.rpc("reject_overtime", { p_record: recordId, p_reason: reason });
  if (error) return { ok: false, error: error.message };
  refresh();
  return { ok: true };
}

/** A wrong approval is reversed with a reason, never deleted (mirrors bonuses). */
export async function reverseOvertime(recordId: string, reason: string): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, [...ADMIN_ROLES]);
  if (!UUID.test(recordId)) return { ok: false, error: "Invalid overtime record." };
  if (!reason.trim()) return { ok: false, error: "A reason is required to reverse overtime." };

  const supabase = await createClient();
  const { error } = await supabase.rpc("reverse_overtime", { p_record: recordId, p_reason: reason });
  if (error) return { ok: false, error: error.message };
  refresh();
  return { ok: true };
}

/** The flat hourly rate (0 = off) and the daily maximum of paid hours. */
export async function updateOvertimeSettings(input: {
  ratePerHour: number;
  maxHoursPerDay: number;
}): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, [...ADMIN_ROLES]);
  const problem = validateOvertimeSettings(input);
  if (problem) return { ok: false, error: problem };

  const supabase = await createClient();
  const { error } = await supabase.rpc("update_overtime_settings", {
    p_rate: input.ratePerHour,
    p_max_hours: input.maxHoursPerDay,
  });
  if (error) return { ok: false, error: error.message };
  refresh();
  return { ok: true };
}

/** `time` is "HH:MM", or null to switch overtime off at this site. */
export async function setLocationOvertimeStart(locationId: string, time: string | null): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, [...ADMIN_ROLES]);
  if (!UUID.test(locationId)) return { ok: false, error: "Invalid work location." };

  let value: string | null = null;
  if (time !== null && time.trim() !== "") {
    value = normalizeClockTime(time);
    if (!value) return { ok: false, error: "Enter a valid time (for example 21:00)." };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("set_location_overtime_start", { p_location: locationId, p_time: value });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/admin/locations");
  revalidatePath("/admin/overtime");
  return { ok: true };
}

/**
 * Run the detector now for the CALLER'S OWN organisation (use when pg_cron
 * isn't set up yet, or to see a record straight away). The detector is
 * service-role only because it spans organisations; the organisation here is
 * taken from the signed-in profile on the server, never from the client.
 */
export async function runOvertimeCheckNow(): Promise<
  { ok: true; summary: { opened: number; completed: number; cancelled: number; flagged: number } } | { ok: false; error: string }
> {
  const requester = await requireProfile();
  requireRole(requester, [...ADMIN_ROLES]);

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("run_overtime_check", { p_org: requester.organization_id });
  if (error) return { ok: false, error: error.message };

  const j = (data ?? {}) as Record<string, unknown>;
  refresh();
  return {
    ok: true,
    summary: {
      opened: Number(j.opened ?? 0),
      completed: Number(j.completed ?? 0),
      cancelled: Number(j.cancelled ?? 0),
      flagged: Number(j.flagged ?? 0),
    },
  };
}
