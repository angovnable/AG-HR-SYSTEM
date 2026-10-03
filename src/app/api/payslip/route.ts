import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { isValidPeriod } from "@/lib/payroll/period";
import { PAYSLIP_EMPLOYEE_COLUMNS, type EmployeeForPayslip } from "@/lib/payroll/payslip-data";
import { ensurePayslipDocument, renderPayslipPdf } from "@/lib/payroll/payslip";

/**
 * Phase 23 — payslip download.
 *
 *   GET /api/payslip?month=YYYY-MM            the signed-in user's own payslip
 *   GET /api/payslip?month=YYYY-MM&employee=  an employee's payslip (admins only)
 *
 * - CLOSED month: the immutable stored PDF is returned via a short-lived
 *   signed URL (redirect), generating it first if needed.
 * - OPEN month: the payslip is PROVISIONAL. It is rendered fresh and streamed
 *   with `Cache-Control: no-store`; nothing is written to storage, so a
 *   mid-month download can never become a stale file.
 *
 * Runs under the caller's RLS: an employee can only ever load their own rows,
 * an admin only their own organisation's.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

export async function GET(request: Request) {
  const profile = await requireProfile();

  const { searchParams } = new URL(request.url);
  const month = searchParams.get("month");
  if (!isValidPeriod(month)) return jsonError("month (YYYY-MM) is required.", 400);

  const requestedEmployee = searchParams.get("employee");
  if (requestedEmployee && !UUID.test(requestedEmployee)) return jsonError("Invalid employee.", 400);
  const employeeId = requestedEmployee ?? profile.id;
  if (employeeId !== profile.id) requireRole(profile, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();
  const { data: employee } = await supabase
    .from("profiles")
    .select(PAYSLIP_EMPLOYEE_COLUMNS)
    .eq("id", employeeId)
    .maybeSingle<EmployeeForPayslip>();
  if (!employee) return jsonError("Employee not found.", 404);
  if (employee.base_salary == null) {
    return jsonError("A base salary hasn't been set for this employee yet.", 409);
  }

  try {
    const ensured = await ensurePayslipDocument(supabase, {
      organizationId: employee.organization_id,
      employee,
      period: month,
      uploadedBy: profile.id,
    });

    if (ensured.kind === "stored") {
      const { data, error } = await supabase.storage
        .from("employee-documents")
        .createSignedUrl(ensured.filePath, 60 * 5);
      if (error || !data) return jsonError(error?.message ?? "Could not create the download link.", 500);
      return NextResponse.redirect(data.signedUrl);
    }

    const { buffer } = await renderPayslipPdf(supabase, employee, month);
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="payslip-${month}-provisional.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : "Failed to generate the payslip.", 500);
  }
}
