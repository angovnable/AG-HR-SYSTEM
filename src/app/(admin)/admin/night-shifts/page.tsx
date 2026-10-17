import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { Card } from "@/components/ui/card";
import { NightShiftReviewActions } from "@/components/admin/night-shift-review-actions";
import { ReverseNightShiftButton } from "@/components/admin/reverse-night-shift-button";
import { NightShiftSettingsForm } from "@/components/admin/night-shift-settings-form";
import { RecordNightShiftForm } from "@/components/admin/record-night-shift-form";
import {
  NIGHT_SHIFT_STATUS_LABEL,
  addDays,
  approvableFrom,
  canApprove,
  formatShiftDate,
  formatShiftSpan,
  type NightShiftStatus,
} from "@/lib/night-shifts/calc";
import { formatNairobiClock } from "@/lib/overtime/calc";
import { nairobiToday, resolvePeriod } from "@/lib/payroll/period";

const TONE: Record<NightShiftStatus, string> = {
  pending: "bg-status-amber-bg text-status-amber",
  approved: "bg-status-green-bg text-status-green",
  rejected: "bg-status-red-bg text-status-red",
  cancelled: "bg-background text-muted",
};

function StatusPill({ status, reversed }: { status: NightShiftStatus; reversed: boolean }) {
  return (
    <span className={"rounded-full px-2 py-0.5 text-xs font-medium " + (reversed ? "bg-background text-muted" : TONE[status])}>
      {reversed ? "Reversed" : NIGHT_SHIFT_STATUS_LABEL[status]}
    </span>
  );
}

type Row = {
  id: string;
  employee_id: string;
  shift_date: string;
  status: string;
  note: string | null;
  applied_by: string;
  decision_reason: string | null;
  amount: number | null;
  pay_period: string | null;
  is_reversed: boolean;
  reversed_reason: string | null;
};

const COLUMNS =
  "id, employee_id, shift_date, status, note, applied_by, decision_reason, amount, pay_period, is_reversed, reversed_reason";

export default async function NightShiftsPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string }>;
}) {
  const profile = await requireProfile();
  requireRole(profile, ["org_admin", "hr_admin", "super_admin"]);

  const { month: monthParam } = await searchParams;
  const { period: month, start, end } = resolvePeriod(monthParam);
  const today = nairobiToday();

  const supabase = await createClient();

  const [{ data: settings }, { data: pending }, { data: decided }, { data: people }, { data: closedRows }] =
    await Promise.all([
      supabase
        .from("organization_settings")
        .select("night_shift_amount_kes, night_shift_window_start")
        .eq("organization_id", profile.organization_id)
        .single(),
      // Everything still waiting on a decision, whatever month it is in.
      supabase.from("night_shifts").select(COLUMNS).eq("status", "pending").order("shift_date").returns<Row[]>(),
      // The chosen month's decided shifts (reversed ones stay visible, flagged).
      supabase
        .from("night_shifts")
        .select(COLUMNS)
        .in("status", ["approved", "rejected", "cancelled"])
        .gte("shift_date", start)
        .lte("shift_date", end)
        .order("shift_date", { ascending: false })
        .returns<Row[]>(),
      supabase.from("profiles").select("id, full_name").eq("role", "employee").eq("status", "active").order("full_name"),
      supabase.from("pay_periods").select("period").eq("status", "closed"),
    ]);

  const nameById = new Map((people ?? []).map((p) => [p.id, p.full_name]));
  const closed = new Set((closedRows ?? []).map((r) => r.period));
  const amount = Number(settings?.night_shift_amount_kes ?? 0);
  const windowStart = String(settings?.night_shift_window_start ?? "18:00:00").slice(0, 5);
  const approvedTotal =
    (decided ?? [])
      .filter((r) => r.status === "approved" && !r.is_reversed)
      .reduce((cents, r) => cents + Math.round(Number(r.amount ?? 0) * 100), 0) / 100;

  // Clock events around each pending shift are shown as EVIDENCE only: no minimum
  // hours are required, so nothing here decides the outcome.
  const pendingRows = pending ?? [];
  const evidence = new Map<string, { type: string; at: string }[]>();
  if (pendingRows.length > 0) {
    const first = pendingRows[0].shift_date;
    const last = pendingRows[pendingRows.length - 1].shift_date;
    const { data: events } = await supabase
      .from("attendance_events")
      .select("employee_id, event_type, client_captured_at")
      .in("employee_id", [...new Set(pendingRows.map((r) => r.employee_id))])
      .gte("client_captured_at", `${first}T12:00:00+03:00`)
      .lt("client_captured_at", `${addDays(last, 1)}T12:00:00+03:00`)
      .order("client_captured_at");
    for (const row of pendingRows) {
      const from = new Date(`${row.shift_date}T12:00:00+03:00`).getTime();
      const to = new Date(`${addDays(row.shift_date, 1)}T12:00:00+03:00`).getTime();
      evidence.set(
        row.id,
        (events ?? [])
          .filter((e) => {
            const t = new Date(e.client_captured_at).getTime();
            return e.employee_id === row.employee_id && t >= from && t < to;
          })
          .map((e) => ({ type: e.event_type, at: e.client_captured_at })),
      );
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Night shifts</h1>
        <p className="text-sm text-muted">
          Employees apply for a night shift you have agreed with them. Once the shift date has passed you approve it as a
          whole — whatever the hours — and one flat amount is added to that month&apos;s pay. The day after a night shift is a
          rest day: no lateness or absence is charged.
        </p>
      </div>

      <NightShiftSettingsForm initial={{ amount, windowStart }} />

      {amount > 0 && (
        <RecordNightShiftForm
          employees={(people ?? []).map((p) => ({ id: p.id, name: p.full_name }))}
          today={today}
        />
      )}

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Needs a decision</h2>
        {pendingRows.map((r) => {
          const periodClosed = closed.has(r.pay_period ?? r.shift_date.slice(0, 7));
          const events = evidence.get(r.id) ?? [];
          return (
            <Card key={r.id} className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-medium">{nameById.get(r.employee_id) ?? "Former employee"}</p>
                  <StatusPill status="pending" reversed={false} />
                  {r.applied_by !== r.employee_id && (
                    <span className="rounded-full bg-background px-2 py-0.5 text-xs text-muted">Recorded by an admin</span>
                  )}
                </div>
                <p className="text-xs text-muted">{formatShiftSpan(r.shift_date)}</p>
                {r.note && <p className="text-xs text-muted">Note: {r.note}</p>}
                <p className="text-xs text-muted">
                  {events.length > 0
                    ? `Clock events (for reference only): ${events
                        .map((e) => `${e.type === "clock_in" ? "in" : "out"} ${formatNairobiClock(e.at)}`)
                        .join(", ")}`
                    : "No clock events around this shift."}
                </p>
                {periodClosed && (
                  <p className="text-xs text-status-amber">
                    {formatMonth(r.shift_date.slice(0, 7))} is closed — reopen it on Payroll before approving.
                  </p>
                )}
              </div>
              <NightShiftReviewActions
                shiftId={r.id}
                canApprove={canApprove(r.shift_date, today)}
                approvableFromLabel={formatShiftDate(approvableFrom(r.shift_date))}
                amount={amount}
              />
            </Card>
          );
        })}
        {pendingRows.length === 0 && (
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
          const status = r.status as NightShiftStatus;
          const periodClosed = r.pay_period != null && closed.has(r.pay_period);
          return (
            <Card key={r.id} className="flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-medium">{nameById.get(r.employee_id) ?? "Former employee"}</p>
                  <StatusPill status={status} reversed={r.is_reversed} />
                </div>
                <p className="text-xs text-muted">{formatShiftSpan(r.shift_date)}</p>
                {status === "rejected" && r.decision_reason && (
                  <p className="text-xs text-muted">Rejected — {r.decision_reason}</p>
                )}
                {status === "cancelled" && <p className="text-xs text-muted">Withdrawn by the employee.</p>}
                {r.is_reversed && (
                  <p className="text-xs text-status-green">
                    Reversed{r.reversed_reason ? ` — ${r.reversed_reason}` : ""}. The following day is back on the normal
                    attendance rules.
                  </p>
                )}
              </div>
              {status === "approved" && (
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span className={"text-sm font-medium " + (r.is_reversed ? "text-muted line-through" : "text-status-green")}>
                    +KES {Number(r.amount ?? 0).toLocaleString()}
                  </span>
                  {!r.is_reversed && !periodClosed && <ReverseNightShiftButton shiftId={r.id} />}
                  {!r.is_reversed && periodClosed && <span className="text-xs text-muted">Month closed</span>}
                </div>
              )}
            </Card>
          );
        })}
        {(decided ?? []).length === 0 && (
          <Card className="py-6 text-center text-sm text-muted">No decided night shifts in this month.</Card>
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
