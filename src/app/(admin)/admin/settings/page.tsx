import Link from "next/link";
import { CalendarOff, MapPin, ScrollText } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { OrganizationSettingsForm } from "@/components/admin/organization-settings-form";
import { RunDayCloseCard } from "@/components/admin/run-day-close-card";
import { CheckExpiringDocumentsCard } from "@/components/admin/check-expiring-documents-card";
import { LeaveTypesManager } from "@/components/admin/leave-types-manager";
import { HolidaysManager } from "@/components/admin/holidays-manager";
import { MfaSecurityCard } from "@/components/admin/mfa-security-card";
import { BrandingForm } from "@/components/admin/branding-form";
import { ThemeColorsForm } from "@/components/admin/theme-colors-form";
import { getOrganizationBranding } from "@/lib/branding/queries";
import { compareLeaveTypes } from "@/lib/leave/balance";
import { nairobiToday } from "@/lib/payroll/period";
import { Card } from "@/components/ui/card";

export default async function SettingsPage() {
  const profile = await requireProfile();
  requireRole(profile, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();
  const { data: settings } = await supabase
    .from("organization_settings")
    .select("late_first_block_minutes, late_first_block_amount_kes, working_days_per_month, working_days_of_week, document_expiry_alert_days, inactivity_timeout_minutes")
    .eq("organization_id", profile.organization_id)
    .single();

  const branding = await getOrganizationBranding(supabase, profile.organization_id);

  // Saved theme colours (null = platform default) for the Theme colours card.
  const { data: themeRow } = await supabase
    .from("organizations")
    .select("brand_color, secondary_color, accent_color")
    .eq("id", profile.organization_id)
    .maybeSingle();
  const themeSaved = themeRow
    ? { primary: themeRow.brand_color, secondary: themeRow.secondary_color, accent: themeRow.accent_color }
    : null;

  // Phase 27: exactly Annual, Sick and Emergency (archived legacy types are inactive).
  const { data: leaveTypeRows } = await supabase
    .from("leave_types")
    .select("id, name, type_key, annual_entitlement_days")
    .eq("organization_id", profile.organization_id)
    .eq("status", "active");
  const leaveTypes = [...(leaveTypeRows ?? [])]
    .sort((a, b) => compareLeaveTypes({ typeKey: a.type_key, name: a.name }, { typeKey: b.type_key, name: b.name }))
    .map((t) => ({ id: t.id, name: t.name, annual_entitlement_days: Number(t.annual_entitlement_days) }));

  const { data: holidays } = await supabase
    .from("public_holidays")
    .select("id, name, holiday_date")
    .order("holiday_date");

  return (
    <div className="mx-auto max-w-lg space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Settings</h1>
        <p className="text-sm text-muted">
          FR-REP-03&apos;s centralized configuration: payroll formulas, leave
          types, and public holidays live here. Work start time, grace
          period, and the geofence list are per work-location and stay on{" "}
          <Link href="/admin/locations" className="text-primary underline">
            Work Locations
          </Link>{" "}
          rather than being duplicated here, since a single organization can
          have more than one site with different hours. The overtime rate and
          daily maximum live on{" "}
          <Link href="/admin/overtime" className="text-primary underline">
            Overtime
          </Link>
          , next to the records they pay.
        </p>
      </div>

      {themeSaved && <ThemeColorsForm initial={themeSaved} />}

      {branding && (
        <BrandingForm
          organizationId={profile.organization_id}
          organizationName={branding.name}
          initial={{
            brandColor: branding.savedBrandColor,
            addressLine: branding.addressLine,
            logoUrl: branding.logoUrl,
          }}
        />
      )}

      {settings && (
        <OrganizationSettingsForm
          initial={{
            lateFirstBlockMinutes: settings.late_first_block_minutes,
            lateFirstBlockAmountKes: Number(settings.late_first_block_amount_kes),
            workingDaysPerMonth: settings.working_days_per_month,
            workingDaysOfWeek: settings.working_days_of_week,
            documentExpiryAlertDays: settings.document_expiry_alert_days,
            inactivityTimeoutMinutes: settings.inactivity_timeout_minutes,
          }}
        />
      )}

      {/* FR-SEC-02/03 (Phase 15) — the "account settings page to re-enroll/disable" */}
      <MfaSecurityCard />

      <LeaveTypesManager leaveTypes={leaveTypes} />

      <HolidaysManager holidays={holidays ?? []} currentYear={Number(nairobiToday().slice(0, 4))} />

      <Card className="space-y-2">
        <p className="text-sm font-medium">Related configuration</p>
        <Link
          href="/admin/locations"
          className="flex items-center gap-2 text-sm text-primary underline"
        >
          <MapPin size={14} />
          Work locations — start time, grace period, geofence radius
        </Link>
        <Link
          href="/admin/closures"
          className="flex items-center gap-2 text-sm text-primary underline"
        >
          <CalendarOff size={14} />
          Company closures — shutdown days charged to annual leave
        </Link>
        <Link
          href="/admin/documents"
          className="flex items-center gap-2 text-sm text-primary underline"
        >
          <ScrollText size={14} />
          Documents — org-wide view of upcoming document/contract expiries
        </Link>
        <Link
          href="/admin/reports/audit"
          className="flex items-center gap-2 text-sm text-primary underline"
        >
          <ScrollText size={14} />
          Audit trail — attendance overrides, salary and deduction changes
        </Link>
      </Card>

      {profile.role === "super_admin" && (
        <>
          <RunDayCloseCard />
          <CheckExpiringDocumentsCard />
        </>
      )}
    </div>
  );
}
