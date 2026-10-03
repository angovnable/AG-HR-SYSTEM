import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth/session";
import { Card } from "@/components/ui/card";
import { resolvePeriod } from "@/lib/payroll/period";
import { loadPayslip } from "@/lib/payroll/payslip-data";
import { getOrganizationBranding } from "@/lib/branding/queries";
import { resolveBrandColor } from "@/lib/branding/color";
import { PayEventRefresh } from "@/components/notifications/pay-event-refresh";
import { DownloadPayslipButton } from "@/components/employee/download-payslip-button";
import { PayslipMonthPicker } from "@/components/employee/payslip-month-picker";
import { PayslipView } from "@/components/employee/payslip-view";

/**
 * Phase 23 (FR-SLP-07) — the on-screen payslip.
 *
 * Everything on this page comes from loadPayslip(), the same function the PDF
 * uses: a closed month renders from its frozen snapshot, an open month from
 * live data and is labelled Provisional. Nothing is summed here, so the page,
 * the PDF, the payroll table and the CSV cannot disagree.
 */
export default async function PayslipPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string }>;
}) {
  const profile = await requireProfile();
  const { month: monthParam } = await searchParams;
  const { period: month } = resolvePeriod(monthParam);

  const supabase = await createClient();
  const [{ model, employee }, branding] = await Promise.all([
    loadPayslip(supabase, profile, month),
    getOrganizationBranding(supabase, profile.organization_id),
  ]);

  return (
    <div className="space-y-4">
      <PayEventRefresh profileId={profile.id} />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold">Payslip</h1>
          {model.hasSalary && (
            <p className="text-xs text-muted">
              {model.provisional
                ? "This month isn't closed yet — figures are provisional and update as deductions and bonuses are recorded."
                : "This month is closed — these figures are final."}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          <PayslipMonthPicker value={month} />
          <DownloadPayslipButton period={month} hasSalary={model.hasSalary} />
        </div>
      </div>

      {model.hasSalary ? (
        <PayslipView
          model={model}
          employee={employee}
          branding={{
            name: branding?.name ?? "Payslip",
            brandColor: branding?.brandColor ?? resolveBrandColor(null),
            addressLine: branding?.addressLine ?? null,
            logoUrl: branding?.logoUrl ?? null,
          }}
        />
      ) : (
        <Card className="text-sm text-muted">
          Your base salary hasn&apos;t been set yet — contact your administrator.
        </Card>
      )}
    </div>
  );
}
