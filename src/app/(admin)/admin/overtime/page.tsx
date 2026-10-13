import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { Card } from "@/components/ui/card";
import { OvertimeReviewActions } from "@/components/admin/overtime-review-actions";
import { ReverseOvertimeButton } from "@/components/admin/reverse-overtime-button";
import { OvertimeSettingsForm } from "@/components/admin/overtime-settings-form";
import { RunOvertimeCheckButton } from "@/components/admin/run-overtime-check-button";
import {
  OVERTIME_STATUS_LABEL,
  formatMinutes,
  formatNairobiClock,
  formatOvertimeDate,
  type OvertimeStatus,
} from "@/lib/overtime/calc";
import { resolvePeriod } from "@/lib/payroll/period";

const TONE: Record<OvertimeStatus, string> = {
  open: "bg-status-amber-bg text-status-amber",
  pending: "bg-status-amber-bg text-status-amber",
  approved: "bg-status-green-bg text-status-green",
  rejected: "bg-status-red-bg text-status-red",
  cancelled: "bg-background text-muted",
};

function StatusPill({ status, reversed }: { status: OvertimeStatus; reversed: boolean }) {
  return (
    <span className={"rounded-full px-2 py-0.5 text-xs font-medium " + (reversed ? "bg-background text-muted" : TONE[status])}>
      {reversed ? "Reversed" : OVERTIME_STATUS_LABEL[status]}
    </span>
  );
}

type Row = {
  id: string;
  employee_id: string;
  work_location_id: string;
  work_date: string;
  overtime_start_at: string;
  counted_from: string;
  ended_at: string | null;
  minutes_worked: number | null;
  no_clock_out: boolean;
  status: string;
  decision_reason: string | null;
  corrected_end_at: string | null;
  paid_minutes: number | null;
  rate_per_hour: number | null;
  amount: number | null;
  capped: boolean;
  pay_period: string | null;
  is_reversed: boolean;
  reversed_reason: string | null;
};

const COLUMNS =
  "id, employee_id, work_location_id, work_date, overtime_start_at, counted_from, ended_at, minutes_worked, no_clock_out, status, decision_reason, corrected_end_at, paid_minutes, rate_per_hour, amount, capped, pay_period, is_reversed, reversed_reason";

export default async function OvertimePage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string }>;
}) {
  const profile = await requireProfile();
  requireRole(profile, ["org_admin", "hr_admin", "super_admin"]);

  const { month: monthParam } = await searchParams;
  const { period: month, start, end } = resolvePeriod(monthParam);

  const supabase = await createClient();

  const [{ data: settings }, { data: undecided }, { data: decided }, { data: people }, { data: sites }, { data: closedRows }] =
    await Promise.all([
      supabase
        .from("organization_settings")
        .select("overtime_rate_per_hour_kes, overtime_max_hours_per_day")
        .eq("organization_id", profile.organization_id)
        .single(),
      // Everything still waiting on someone, whatever month it is in.
      supabase
        .from("overtime_records")
        .select(COLUMNS)
        .in("status", ["open", "pending"])
        .order("work_date", { ascending: false })
        .returns<Row[]>(),
      // The chosen month's decided records (reversed ones stay visible, flagged).
      supabase
        .from("overtime_records")
        .select(COLUMNS)
        .in("status", ["approved", "rejected", "cancelled"])
        .gte("work_date", start)
        .lte("work_date", end)
        .order("work_date", { ascending: false })
        .returns<Row[]>(),
      supabase.from("profiles").select("id, full_name").eq("role", "employee"),
      supabase.from("work_locations").select("id, name, overtime_start_time"),
      supabase.from("pay_periods").select("period").eq("status", "closed"),
    ]);

  const nameById = new Map((people ?? []).map((p) => [p.id, p.full_name]));
  const siteById = new Map((sites ?? []).map((l) => [l.id, l]));
  const closed = new Set((closedRows ?? []).map((r) => r.period));
  const rate = Number(settings?.overtime_rate_per_hour_kes ?? 0);
  const maxHours = Number(settings?.overtime_max_hours_per_day ?? 6);
  const anySiteOn = (sites ?? []).some((l) => l.overtime_start_time != null);
  const approvedTotal = (decided ?? [])
    .filter((r) => r.status === "approved" && !r.is_reversed)
    .reduce((cents, r) => cents + Math.round(Number(r.amount ?? 0) * 100), 0) / 100;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Overtime</h1>
          <p className="text-sm text-muted">
            When someone is still clocked in past their site&apos;s overtime start time, you are told here. Approved
            overtime is added to that month&apos;s pay at one flat hourly rate.
          </p>
        </div>
        <RunOvertimeCheckButton />
      </div>

      <OvertimeSettingsForm initial={{ ratePerHour: rate, maxHoursPerDay: maxHours }} />

      {rate > 0 && !anySiteOn && (
        <p className="rounded-lg bg-status-amber-bg px-3 py-2 text-sm text-status-amber">
          No work location has an overtime start time yet, so nothing will be recorded.{" "}
          <Link href="/admin/locations" className="underline">
            Set one on Work Locations
          </Link>
          .
        </p>
      )}

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Needs a decision</h2>
        {(undecided ?? []).map((r) => {
          const site = siteById.get(r.work_location_id);
          const status = r.status as "open" | "pending";
          const periodClosed = closed.has(r.pay_period ?? r.work_date.slice(0, 7));
          return (
            <Card key={r.id} className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-medium">{nameById.get(r.employee_id) ?? "Former employee"}</p>
                  <StatusPill status={status} reversed={false} />
                  {r.no_clock_out && (
                    <span className="rounded-full bg-status-red-bg px-2 py-0.5 text-xs font-medium text-status-red">
                      No clock-out
                    </span>
                  )}
                </div>
                <p className="text-xs text-muted">
                  {formatOvertimeDate(r.work_date)} · {site?.name ?? "Work location"} · from{" "}
                  {formatNairobiClock(r.counted_from)}
                  {r.ended_at
                    ? ` · clocked out ${formatNairobiClock(r.ended_at)} (${formatMinutes(r.minutes_worked ?? 0)})`
                    : " · still clocked in"}
                </p>
                {r.no_clock_out && (
                  <p className="text-xs text-status-red">
                    No reliable clock-out was recorded. Enter the real end time to approve it.
                  </p>
                )}
                {periodClosed && (
                  <p className="text-xs text-status-amber">
                    {formatMonth(r.work_date.slice(0, 7))} is closed — reopen it on Payroll before approving.
                  </p>
                )}
              </div>
              <OvertimeReviewActions
                recordId={r.id}
                status={status}
                noClockOut={r.no_clock_out}
                countedFromIso={r.counted_from}
                workedMinutes={r.ended_at ? (r.minutes_worked ?? 0) : null}
                ratePerHour={rate}
                maxHoursPerDay={maxHours}
              />
            </Card>
          );
        })}
        {(undecided ?? []).length === 0 && (
          <Card className="py-6 text-center text-sm text-muted">Nothing is waiting for a decision.</Card>
        )}
      </section>

      <section className="space-y-2">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-lg font-semibold">Decided — {formatMonth(month)}</h2>
            {approvedTotal > 0 && (
              <p className="text-xs text-muted">Approved this month: KES {approvedTotal.toLocaleString()}</p>
            )}
          </div>
          <form method="get" className="flex items-center gap-2">
            <input
              type="month"
              name="month"
              defaultValue={month}
              className="h-9 rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary"
            />
            <button type="submit" className="rounded-lg border border-border px-3 py-1.5 text-sm font-medium">
              View
            </button>
          </form>
        </div>
        {(decided ?? []).map((r) => {
          const status = r.status as OvertimeStatus;
          const periodClosed = r.pay_period != null && closed.has(r.pay_period);
          return (
            <Card key={r.id} className="flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-medium">{nameById.get(r.employee_id) ?? "Former employee"}</p>
                  <StatusPill status={status} reversed={r.is_reversed} />
                </div>
                <p className="text-xs text-muted">
                  {formatOvertimeDate(r.work_date)} · {siteById.get(r.work_location_id)?.name ?? "Work location"}
                  {status === "approved" && r.paid_minutes != null
                    ? ` · ${formatMinutes(r.paid_minutes)} at KES ${Number(r.rate_per_hour ?? 0).toLocaleString()}/hr${
                        r.capped ? " (capped at the daily maximum)" : ""
                      }`
                    : ""}
                </p>
                {r.corrected_end_at && (
                  <p className="text-xs text-muted">
                    End time corrected to {formatNairobiClock(r.corrected_end_at)}
                    {r.decision_reason ? ` — ${r.decision_reason}` : ""}
                  </p>
                )}
                {status === "rejected" && r.decision_reason && (
                  <p className="text-xs text-muted">Rejected — {r.decision_reason}</p>
                )}
                {status === "cancelled" && (
                  <p className="text-xs text-muted">
                    The employee had already clocked out before overtime started, so nothing is owed.
                  </p>
                )}
                {r.is_reversed && (
                  <p className="text-xs text-status-green">
                    Reversed{r.reversed_reason ? ` — ${r.reversed_reason}` : ""}
                  </p>
                )}
              </div>
              {status === "approved" && (
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span className={"text-sm font-medium " + (r.is_reversed ? "text-muted line-through" : "text-status-green")}>
                    +KES {Number(r.amount ?? 0).toLocaleString()}
                  </span>
                  {!r.is_reversed && !periodClosed && <ReverseOvertimeButton recordId={r.id} />}
                  {!r.is_reversed && periodClosed && <span className="text-xs text-muted">Month closed</span>}
                </div>
              )}
            </Card>
          );
        })}
        {(decided ?? []).length === 0 && (
          <Card className="py-6 text-center text-sm text-muted">No decided overtime in this month.</Card>
        )}
      </section>
    </div>
  );
}

function formatMonth(period: string): string {
  const [year, month] = period.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}
