/* eslint-disable @next/next/no-img-element -- short-lived signed Supabase URL; next/image adds nothing here */
import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { Amount, SalaryToggle } from "@/components/employee/salary-visibility";
import { periodBounds } from "@/lib/payroll/period";
import {
  explainDeductionGroup,
  formatKes,
  formatShortDate,
  reversedFootnote,
  type PayslipEmployee,
  type PayslipModel,
} from "@/lib/payroll/payslip-model";

/**
 * Phase 23 (FR-SLP-07) — the on-screen payslip. Same structure and colour as
 * the PDF and fed by the very same PayslipModel, so screen, PDF, payroll
 * table and CSV cannot disagree. Each earnings/deductions line expands (native
 * <details>, no client JS) to show the full reason and every date.
 */

type Branding = {
  name: string;
  brandColor: string;
  addressLine: string | null;
  logoUrl: string | null;
};

function Line({
  label,
  amount,
  note,
  children,
}: {
  label: string;
  amount: string;
  note?: string | null;
  children?: ReactNode;
}) {
  const row = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block text-sm">{label}</span>
        {note && <span className="mt-0.5 block text-xs text-muted">{note}</span>}
      </span>
      <Amount className="shrink-0 text-right text-sm tabular-nums" value={amount} />
    </>
  );

  if (!children) {
    return <div className="flex items-start justify-between gap-4 border-b border-border py-2.5">{row}</div>;
  }

  return (
    <details className="group border-b border-border">
      <summary className="flex cursor-pointer list-none items-start justify-between gap-4 py-2.5 [&::-webkit-details-marker]:hidden">
        {row}
        <ChevronDown
          size={14}
          className="mt-1 shrink-0 text-muted transition-transform group-open:rotate-180"
          aria-hidden
        />
      </summary>
      <div className="pb-3 text-xs leading-relaxed text-muted">{children}</div>
    </details>
  );
}

function Section({ title, accent, children }: { title: string; accent: string; children: ReactNode }) {
  return (
    <section>
      <h2
        className="border-b pb-1 text-xs font-semibold uppercase tracking-wider"
        style={{ color: accent, borderColor: accent }}
      >
        {title}
      </h2>
      {children}
    </section>
  );
}

function Total({ label, amount }: { label: string; amount: string }) {
  return (
    <div className="flex justify-between pt-2 text-sm font-semibold">
      <span>{label}</span>
      <Amount className="tabular-nums" value={amount} />
    </div>
  );
}

function Field({ label, value, capitalise }: { label: string; value: string | null; capitalise?: boolean }) {
  return (
    <div>
      <p className="text-[10px] uppercase tracking-wider text-muted">{label}</p>
      <p className={"text-sm font-medium" + (capitalise ? " capitalize" : "")}>{value ?? "—"}</p>
    </div>
  );
}

export function PayslipView({
  model,
  employee,
  branding,
}: {
  model: PayslipModel;
  employee: PayslipEmployee;
  branding: Branding;
}) {
  const accent = branding.brandColor;
  const { start, end } = periodBounds(model.period);
  const periodRange = `${formatShortDate(start)} – ${formatShortDate(end)} ${end.slice(0, 4)}`;
  const footnote = reversedFootnote(model.reversedCount);

  return (
    <article className="overflow-hidden rounded-xl border border-border bg-surface shadow-sm">
      {/* Header band */}
      <header
        className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 text-white sm:px-6"
        style={{ backgroundColor: accent }}
      >
        <div className="flex min-w-0 items-center gap-3">
          {branding.logoUrl && (
            <span className="flex h-10 shrink-0 items-center rounded bg-white px-1.5">
              <img
                src={branding.logoUrl}
                alt={`${branding.name} logo`}
                className="max-h-8 w-auto max-w-[120px] object-contain"
              />
            </span>
          )}
          <div className="min-w-0">
            <p className="truncate text-base font-semibold">{branding.name}</p>
            {branding.addressLine && branding.addressLine.trim() !== "" && (
              <p className="truncate text-[11px] opacity-90">{branding.addressLine}</p>
            )}
          </div>
        </div>
        <div className="text-right">
          <p className="text-sm font-semibold">Payslip — {model.periodLabel}</p>
          {model.provisional && (
            <span className="mt-1 inline-block rounded-full border border-white px-2 py-px text-[10px] tracking-widest">
              PROVISIONAL
            </span>
          )}
        </div>
      </header>

      <div className="space-y-6 px-4 py-5 sm:px-6">
        {/* Employee block */}
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-3">
            <Field label="Employee" value={employee.fullName} />
            <Field label="Department" value={employee.departmentName} />
            <Field label="Employment type" value={employee.employmentType} capitalise />
          </div>
          <div className="space-y-3">
            <Field label="Pay period" value={periodRange} />
            <Field label="Position" value={employee.jobTitle} />
          </div>
        </div>

        {/* Pay figures start hidden for the employee; the eye button reveals them. */}
        <div className="-mb-3 flex justify-end">
          <SalaryToggle />
        </div>

        {/* Summary strip */}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div className="rounded-lg bg-background px-3 py-2.5">
            <p className="text-[10px] uppercase tracking-wider text-muted">Earnings</p>
            <p className="text-right text-base font-semibold tabular-nums"><Amount value={formatKes(model.earnings)} /></p>
          </div>
          <div className="rounded-lg bg-background px-3 py-2.5">
            <p className="text-[10px] uppercase tracking-wider text-muted">Deductions</p>
            <p className="text-right text-base font-semibold tabular-nums"><Amount value={formatKes(model.totalDeductions)} /></p>
          </div>
          <div className="rounded-lg px-3 py-2.5 text-white" style={{ backgroundColor: accent }}>
            <p className="text-[10px] uppercase tracking-wider opacity-90">Net pay</p>
            <p className="text-right text-base font-semibold tabular-nums"><Amount value={formatKes(model.netPay)} /></p>
          </div>
        </div>

        {/* Earnings */}
        <Section title="Earnings" accent={accent}>
          <Line label="Base salary" amount={formatKes(model.baseSalary)} />
          {model.bonuses.map((b, i) => (
            <Line key={i} label={b.label} amount={formatKes(b.amount)}>
              <p>
                <span className="font-medium text-foreground">{b.categoryLabel}.</span>{" "}
                {b.fullReason || "No reason was recorded."}
              </p>
            </Line>
          ))}
          {model.overtime && (
            <Line label={model.overtime.label} amount={formatKes(model.overtime.amount)} note={model.overtime.dateText}>
              <p>
                Time worked past your site&apos;s overtime start time, approved by an administrator and paid at a flat
                hourly rate, to the nearest shilling.
              </p>
              {model.overtime.count > 1 && (
                <p className="mt-1">Dates: {model.overtime.dates.map(formatShortDate).join(", ")}</p>
              )}
            </Line>
          )}
          {model.nightShift && (
            <Line label={model.nightShift.label} amount={formatKes(model.nightShift.amount)} note={model.nightShift.dateText}>
              <p>
                A night shift you applied for and an administrator approved after it was done. One flat amount is paid
                per shift, whatever the hours, and it is counted in the month the shift started.
              </p>
              {model.nightShift.count > 1 && (
                <p className="mt-1">Dates: {model.nightShift.dates.map(formatShortDate).join(", ")}</p>
              )}
            </Line>
          )}
          <Total label="Total earnings" amount={formatKes(model.earnings)} />
        </Section>

        {/* Deductions */}
        <Section title="Deductions" accent={accent}>
          {model.deductions.length === 0 && <p className="py-2.5 text-sm text-muted">No deductions this period.</p>}
          {model.deductions.map((d, i) => (
            <Line key={i} label={d.label} amount={formatKes(d.amount)} note={d.dateText}>
              <p>{explainDeductionGroup(d)}</p>
              {d.count > 1 && (
                <p className="mt-1">Dates: {d.dates.map(formatShortDate).join(", ")}</p>
              )}
            </Line>
          ))}
          <Total label="Total deductions" amount={formatKes(model.totalDeductions)} />
          {footnote && <p className="mt-2 text-xs text-muted">{footnote}</p>}
        </Section>
      </div>
    </article>
  );
}
