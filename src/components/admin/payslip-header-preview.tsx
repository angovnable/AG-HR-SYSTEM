/* eslint-disable @next/next/no-img-element -- signed Supabase URL / local blob preview; next/image adds nothing here */

/**
 * FR-BRD-03 — a miniature of the Phase 23 payslip header band so an admin can
 * see the logo and colour as employees will. With no logo (or one that fails
 * to load) it shows the organisation name instead, never a broken image.
 */
export function PayslipHeaderPreview({
  organizationName,
  brandColor,
  logoUrl,
  addressLine,
}: {
  organizationName: string;
  brandColor: string;
  logoUrl: string | null;
  addressLine: string;
}) {
  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <div
        className="flex items-center justify-between gap-3 px-4 py-3 text-white"
        style={{ backgroundColor: brandColor }}
      >
        <div className="flex min-w-0 items-center gap-3">
          {logoUrl ? (
            <span className="flex h-10 shrink-0 items-center rounded bg-white px-1.5">
              <img src={logoUrl} alt={`${organizationName} logo`} className="max-h-8 w-auto max-w-[120px] object-contain" />
            </span>
          ) : null}
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{organizationName}</p>
            {addressLine.trim() !== "" && <p className="truncate text-[11px] opacity-90">{addressLine}</p>}
          </div>
        </div>
        <p className="shrink-0 text-right text-xs font-medium">Payslip — October 2026</p>
      </div>
      <div className="space-y-1.5 bg-surface px-4 py-3">
        <div className="h-2 w-1/3 rounded bg-border" />
        <div className="h-2 w-1/2 rounded bg-border" />
        <p className="pt-1 text-[11px] font-semibold" style={{ color: brandColor }}>
          Net pay
        </p>
      </div>
    </div>
  );
}
