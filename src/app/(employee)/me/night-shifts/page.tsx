import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth/session";
import { Card } from "@/components/ui/card";
import { ApplyNightShiftForm } from "@/components/employee/apply-night-shift-form";
import { WithdrawNightShiftButton } from "@/components/employee/withdraw-night-shift-button";
import {
  NIGHT_SHIFT_STATUS_LABEL,
  canWithdraw,
  formatShiftSpan,
  type NightShiftStatus,
} from "@/lib/night-shifts/calc";
import { nairobiToday } from "@/lib/payroll/period";

const TONE: Record<NightShiftStatus, string> = {
  pending: "bg-status-amber-bg text-status-amber",
  approved: "bg-status-green-bg text-status-green",
  rejected: "bg-status-red-bg text-status-red",
  cancelled: "bg-background text-muted",
};

export default async function EmployeeNightShiftsPage() {
  const profile = await requireProfile();
  const supabase = await createClient();
  const today = nairobiToday();

  const [{ data: settings }, { data: shifts }] = await Promise.all([
    supabase
      .from("organization_settings")
      .select("night_shift_amount_kes")
      .eq("organization_id", profile.organization_id)
      .single(),
    supabase
      .from("night_shifts")
      .select("id, shift_date, status, note, decision_reason, amount, is_reversed, reversed_reason")
      .eq("employee_id", profile.id)
      .order("shift_date", { ascending: false })
      .limit(50),
  ]);

  const amount = Number(settings?.night_shift_amount_kes ?? 0);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Night shifts</h1>
        <p className="text-sm text-muted">
          Apply for a night shift you have agreed with your administrator. After it is worked they approve it, and a flat
          amount is added to your pay.
        </p>
      </div>

      {amount > 0 ? (
        <ApplyNightShiftForm today={today} amount={amount} />
      ) : (
        <Card className="text-sm text-muted">Night shifts are not switched on for your organisation yet.</Card>
      )}

      <section className="space-y-2">
        <h2 className="text-sm font-semibold">Your applications</h2>
        {(shifts ?? []).map((s) => {
          const status = s.status as NightShiftStatus;
          return (
            <Card key={s.id} className="flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-medium">{formatShiftSpan(s.shift_date)}</p>
                  <span
                    className={
                      "rounded-full px-2 py-0.5 text-xs font-medium " +
                      (s.is_reversed ? "bg-background text-muted" : TONE[status])
                    }
                  >
                    {s.is_reversed ? "Reversed" : NIGHT_SHIFT_STATUS_LABEL[status]}
                  </span>
                </div>
                {s.note && <p className="text-xs text-muted">Note: {s.note}</p>}
                {status === "rejected" && s.decision_reason && (
                  <p className="text-xs text-muted">Not approved — {s.decision_reason}</p>
                )}
                {s.is_reversed && s.reversed_reason && (
                  <p className="text-xs text-muted">Reversed — {s.reversed_reason}</p>
                )}
                {status === "pending" && (
                  <p className="text-xs text-muted">
                    {canWithdraw(s.shift_date, today)
                      ? "Waiting for the shift to be worked and approved."
                      : "Waiting for your administrator to approve it."}
                  </p>
                )}
              </div>
              {status === "approved" && (
                <span className={"shrink-0 text-sm font-medium " + (s.is_reversed ? "text-muted line-through" : "text-status-green")}>
                  +KES {Number(s.amount ?? 0).toLocaleString()}
                </span>
              )}
              {status === "pending" && canWithdraw(s.shift_date, today) && <WithdrawNightShiftButton shiftId={s.id} />}
            </Card>
          );
        })}
        {(shifts ?? []).length === 0 && <Card className="py-6 text-center text-sm text-muted">No night shifts yet.</Card>}
      </section>
    </div>
  );
}
