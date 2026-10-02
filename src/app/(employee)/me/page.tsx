import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth/session";
import { ClockInWidget } from "@/components/employee/clock-in-widget";
import { Card } from "@/components/ui/card";
import { StatusBadge, type Status } from "@/components/ui/status-badge";

export default async function EmployeeHomePage() {
  const profile = await requireProfile();
  const supabase = await createClient();

  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);

  // Independent queries — run them together instead of one after another.
  const [locationResult, eventsResult, statusResult] = await Promise.all([
    profile.work_location_id
      ? supabase.from("work_locations").select("name").eq("id", profile.work_location_id).single()
      : Promise.resolve({ data: null }),
    supabase
      .from("attendance_events")
      .select("event_type, client_captured_at")
      .eq("employee_id", profile.id)
      .gte("client_captured_at", todayStart.toISOString())
      .order("client_captured_at", { ascending: true }),
    supabase
      .from("attendance_days")
      .select("status, minutes_late")
      .eq("employee_id", profile.id)
      .eq("work_date", new Date().toISOString().slice(0, 10))
      .maybeSingle(),
  ]);
  const locationName = locationResult.data?.name ?? null;
  const todayEvents = eventsResult.data;
  const todayStatus = statusResult.data;

  const lastEvent = todayEvents?.[todayEvents.length - 1];
  const nextEventType = lastEvent?.event_type === "clock_in" ? "clock_out" : "clock_in";

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold">Hi, {profile.full_name.split(" ")[0]}</h1>
          <p className="text-sm text-muted">
            {new Date().toLocaleDateString(undefined, {
              weekday: "long",
              month: "long",
              day: "numeric",
            })}
          </p>
        </div>
        {todayStatus && (
          <StatusBadge status={todayStatus.status as Status} />
        )}
      </div>

      <ClockInWidget nextEventType={nextEventType} locationName={locationName} />

      {todayEvents && todayEvents.length > 0 && (
        <Card>
          <p className="mb-2 text-sm font-medium">Today</p>
          <ul className="space-y-1 text-sm">
            {todayEvents.map((event, i) => (
              <li key={i} className="flex justify-between text-muted">
                <span>{event.event_type === "clock_in" ? "Clocked in" : "Clocked out"}</span>
                <span>
                  {new Date(event.client_captured_at).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
