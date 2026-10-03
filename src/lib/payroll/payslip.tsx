import "server-only";
import { renderToBuffer } from "@react-pdf/renderer";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/types/database.types";
import { downloadOrganizationLogo } from "@/lib/branding/queries";
import { resolveBrandColor } from "@/lib/branding/color";
import { readImageInfo } from "@/lib/branding/logo";
import { loadPayslip, type EmployeeForPayslip } from "@/lib/payroll/payslip-data";
import { periodBounds } from "@/lib/payroll/period";
import {
  PayslipDocument,
  type PayslipBranding,
  type PayslipLogo,
} from "@/lib/payroll/payslip-template";

/**
 * Payslip PDF generation (Phase 10, redesigned in Phase 23 — FR-SLP-01..08).
 *
 * This module is the one place that turns an (employee, period) pair into a
 * PDF. Every figure comes from loadPayslip() — the same shared data path the
 * on-screen /me/payslip page uses — so the PDF and the screen cannot disagree.
 *
 * Caching rules (this is the Phase 23 fix for the "stale payslip" finding):
 *
 *  - CLOSED month (a pay_period_entries snapshot exists): the payslip is
 *    immutable, so the file is stored once at the deterministic path
 *    `{org}/{employee}/payslip/{YYYY-MM}.pdf` in the employee-documents bucket
 *    (same bucket, table and RLS as Phase 9) and served from there. It is only
 *    re-rendered when the snapshot is newer than the stored file (the month
 *    was reopened and re-closed) or when an admin forces it.
 *  - OPEN month: the payslip is PROVISIONAL. It is rendered fresh on every
 *    request and NEVER stored — storing a mid-month file is exactly what used
 *    to leave employees holding a partial payslip. Callers stream the bytes
 *    (see app/api/payslip/route.ts) instead of linking to a stored file.
 *
 * There is no queue or worker in this stack; bulk generation is driven in
 * small batches from the page (Phase 24).
 */

type AnyServerClient = SupabaseClient<Database>;

export function payslipFilePath(organizationId: string, employeeId: string, period: string): string {
  return `${organizationId}/${employeeId}/payslip/${period}.pdf`;
}

export { periodBounds };

/** "3 Oct 2026, 14:05 EAT" — the generation stamp is always Nairobi time. */
export function formatGeneratedAt(now: Date = new Date()): string {
  const text = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Nairobi",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(now);
  return `${text} EAT`;
}

/**
 * Name, brand colour, address line and (when readable) the logo bytes. A
 * missing, unreadable or invalid logo returns null so the template falls back
 * to the organisation name — never a broken image.
 */
export async function loadPayslipBranding(
  supabase: AnyServerClient,
  organizationId: string,
): Promise<{ branding: PayslipBranding; logo: PayslipLogo | null }> {
  const { data } = await supabase
    .from("organizations")
    .select("name, logo_path, brand_color, address_line")
    .eq("id", organizationId)
    .maybeSingle();

  const branding: PayslipBranding = {
    name: data?.name ?? "Payslip",
    brandColor: resolveBrandColor(data?.brand_color),
    addressLine: data?.address_line ?? null,
  };

  const file = await downloadOrganizationLogo(supabase, data?.logo_path ?? null);
  const info = file ? readImageInfo(file.bytes) : null;
  const logo: PayslipLogo | null =
    file && info ? { bytes: file.bytes, type: file.type, width: info.width, height: info.height } : null;

  return { branding, logo };
}

/**
 * Renders one employee/period payslip to a Buffer. Pure w.r.t. storage —
 * callers decide whether (and where) to persist the result. `provisional`
 * tells them whether it may be stored at all.
 */
export async function renderPayslipPdf(
  supabase: AnyServerClient,
  employee: EmployeeForPayslip,
  period: string,
): Promise<{ buffer: Buffer; provisional: boolean }> {
  const [{ model, employee: payslipEmployee }, { branding, logo }] = await Promise.all([
    loadPayslip(supabase, employee, period),
    loadPayslipBranding(supabase, employee.organization_id),
  ]);

  const buffer = await renderToBuffer(
    <PayslipDocument
      data={{ model, employee: payslipEmployee, branding, logo, generatedAt: formatGeneratedAt() }}
    />,
  );
  return { buffer, provisional: model.provisional };
}

export type EnsuredPayslip =
  | {
      kind: "stored";
      documentId: string;
      filePath: string;
      created: boolean;
      /** True when a PDF was rendered and uploaded in this call (new, stale, or forced). */
      rendered: boolean;
    }
  /** The month is still open: nothing was rendered or stored. Stream it instead. */
  | { kind: "provisional" };

/**
 * For a CLOSED month: generates (if missing or stale) and returns the
 * employee_documents row for one employee/period, uploading the PDF under the
 * deterministic path. For an OPEN month returns { kind: "provisional" } and
 * writes nothing.
 *
 * `force` re-renders and overwrites a closed month's file — used by admin
 * regeneration (e.g. to pick up a template change), never by the
 * employee-facing download path.
 */
export async function ensurePayslipDocument(
  supabase: AnyServerClient,
  params: {
    organizationId: string;
    employee: EmployeeForPayslip;
    period: string;
    uploadedBy: string;
    force?: boolean;
  },
): Promise<EnsuredPayslip> {
  const filePath = payslipFilePath(params.organizationId, params.employee.id, params.period);

  const { data: entry } = await supabase
    .from("pay_period_entries")
    .select("created_at")
    .eq("employee_id", params.employee.id)
    .eq("period", params.period)
    .maybeSingle();
  if (!entry) return { kind: "provisional" };

  let force = params.force ?? false;
  if (!force) {
    const { data: existing } = await supabase
      .from("employee_documents")
      .select("id, file_path, uploaded_at")
      .eq("file_path", filePath)
      .maybeSingle();
    if (existing) {
      // A file made before the period was (re)closed is stale: the snapshot
      // is the source of truth, so re-render once instead of serving it.
      const stale = new Date(entry.created_at) > new Date(existing.uploaded_at);
      if (!stale) return { kind: "stored", documentId: existing.id, filePath, created: false, rendered: false };
      force = true;
    }
  }

  const { buffer } = await renderPayslipPdf(supabase, params.employee, params.period);

  const { error: uploadError } = await supabase.storage
    .from("employee-documents")
    .upload(filePath, buffer, { contentType: "application/pdf", upsert: true });
  if (uploadError) throw new Error(uploadError.message);

  if (force) {
    // Overwrite convention for a re-generated period: replace the row's
    // metadata rather than insert a second row against the same
    // (now-overwritten) file_path, which is unique.
    const { data: existing } = await supabase
      .from("employee_documents")
      .select("id")
      .eq("file_path", filePath)
      .maybeSingle();
    if (existing) {
      const { error } = await supabase
        .from("employee_documents")
        .update({ uploaded_by: params.uploadedBy, uploaded_at: new Date().toISOString() })
        .eq("id", existing.id);
      if (error) throw new Error(error.message);
      return { kind: "stored", documentId: existing.id, filePath, created: false, rendered: true };
    }
  }

  const { data: inserted, error } = await supabase
    .from("employee_documents")
    .insert({
      organization_id: params.organizationId,
      profile_id: params.employee.id,
      document_type: "payslip",
      file_path: filePath,
      uploaded_by: params.uploadedBy,
      expiry_date: null,
    })
    .select("id")
    .single();
  if (error || !inserted) throw new Error(error?.message ?? "Failed to record the payslip document.");

  return { kind: "stored", documentId: inserted.id, filePath, created: true, rendered: true };
}
