import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth/session";
import { ClockInWidget } from "@/components/employee/clock-in-widget";
import { Card } from "@/components/ui/card";
import { ThisMonthCard } from "@/components/employee/this-month-card";
import { PayEventRefresh } from "@/components/notifications/pay-event-refresh";
import { loadMonthSummary } from "@/lib/payroll/month-summary";
import { currentPeriod } from "@/lib/payroll/period";
import { StatusBadge, type Status } from "@/components/ui/status-badge";
import { nonDeductibleLabel } from "@/lib/attendance/day-display";
import { APP_TIME_ZONE, formatClockTime, nairobiDateString, startOfNairobiDay } from "@/lib/attendance/time";
import { calculateAbsenceDeduction, DEFAULT_LATENESS_RULE } from "@/lib/payroll/deductions";

export default async function EmployeeHomePage() {
  const profile = await requireProfile();
  const supabase = await createClient();

  // "Today" is the Africa/Nairobi calendar day (the same day attendance_days.work_date
  // uses), NOT the server's: on a UTC host the server's midnight is 03:00 in Nairobi.
  const todayStart = startOfNairobiDay();

  // Independent queries — run them together instead of one after another.
  const [locationResult, eventsResult, statusResult, monthSummary, settingsResult] = await Promise.all([
    profile.work_location_id
      ? supabase.from("work_locations").select("name").eq("id", profile.work_location_id).single()
      : Promise.resolve({ data: null }),
    supabase
      .from("attendance_events")
      .select("event_type, client_captured_at, time_source")
      .eq("employee_id", profile.id)
      .gte("client_captured_at", todayStart.toISOString())
      .order("client_captured_at", { ascending: true }),
    supabase
      .from("attendance_days")
      .select("status, minutes_late, non_deductible_reason")
      .eq("employee_id", profile.id)
      .eq("work_date", nairobiDateString())
      .maybeSingle(),
    // Phase 21 (FR-NTF-04): month-to-date bonuses, deductions, projected net.
    loadMonthSummary(supabase, profile.id, profile.base_salary, currentPeriod()),
    // Phase 28B: the organisation's lateness rule + working days, for the live clock-in message.
    supabase
      .from("organization_settings")
      .select("late_first_block_minutes, late_first_block_amount_kes, working_days_per_month")
      .eq("organization_id", profile.organization_id)
      .maybeSingle(),
  ]);
  const locationName = locationResult.data?.name ?? null;
  const todayEvents = eventsResult.data;
  const todayStatus = statusResult.data;
  const settings = settingsResult.data;
  const latenessRule = settings
    ? {
        blockMinutes: settings.late_first_block_minutes,
        blockAmountKes: Number(settings.late_first_block_amount_kes),
      }
    : DEFAULT_LATENESS_RULE;
  // Same daily wage the backend cap uses (salary ÷ working days per month); null = can't preview.
  const dailyWage =
    profile.base_salary != null && settings && settings.working_days_per_month > 0
      ? calculateAbsenceDeduction(Number(profile.base_salary), settings.working_days_per_month)
      : null;

  const lastEvent = todayEvents?.[todayEvents.length - 1];
  const nextEventType = lastEvent?.event_type === "clock_in" ? "clock_out" : "clock_in";

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold">Hi, {profile.full_name.split(" ")[0]}</h1>
          <p className="text-sm text-muted">
            {new Date().toLocaleDateString("en-GB", {
              timeZone: APP_TIME_ZONE,
              weekday: "long",
              month: "long",
              day: "numeric",
            })}
          </p>
        </div>
        {todayStatus &&
          (todayStatus.non_deductible_reason ? (
            <span className="rounded-full bg-status-green-bg px-2.5 py-1 text-xs font-medium text-status-green">
              {nonDeductibleLabel(todayStatus.non_deductible_reason)}
            </span>
          ) : (
            <StatusBadge status={todayStatus.status as Status} />
          ))}
      </div>

      <ClockInWidget
        nextEventType={nextEventType}
        locationName={locationName}
        latenessRule={latenessRule}
        dailyWage={dailyWage}
        employeeId={profile.id}
      />

      <ThisMonthCard summary={monthSummary} />
      <PayEventRefresh profileId={profile.id} />

      {todayEvents && todayEvents.length > 0 && (
        <Card>
          <p className="mb-2 text-sm font-medium">Today</p>
          <ul className="space-y-1 text-sm">
            {todayEvents.map((event, i) => (
              <li key={i} className="flex justify-between text-muted">
                <span>{event.event_type === "clock_in" ? "Clocked in" : "Clocked out"}</span>
                <span>
                  {formatClockTime(event.client_captured_at)}
                  {event.time_source === "device_offline" && (
                    <span className="ml-1 text-xs">(recorded offline)</span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
