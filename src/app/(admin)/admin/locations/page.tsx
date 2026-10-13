import Link from "next/link";
import { Plus } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { LocationStatusToggle } from "@/components/admin/location-status-toggle";
import { LocationOvertimeEditor } from "@/components/admin/location-overtime-editor";
import type { RowStatus } from "@/lib/types/enums";

export default async function LocationsPage() {
  const profile = await requireProfile();
  requireRole(profile, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();
  const { data: locations } = await supabase
    .from("work_locations")
    .select("id, name, latitude, longitude, radius_meters, start_time, grace_period_minutes, overtime_start_time, status")
    .order("name")
    .returns<
      {
        id: string;
        name: string;
        latitude: number;
        longitude: number;
        radius_meters: number;
        start_time: string;
        grace_period_minutes: number;
        overtime_start_time: string | null;
        status: RowStatus;
      }[]
    >();

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Work locations</h1>
          <p className="text-sm text-muted">
            Employees can only clock in within a location&apos;s radius.
          </p>
        </div>
        <Link href="/admin/locations/new">
          <Button>
            <Plus size={16} />
            Add location
          </Button>
        </Link>
      </div>

      <div className="space-y-3">
        {locations?.map((location) => (
          <Card key={location.id}>
            <div className="flex items-center justify-between">
              <div>
                <p className="font-medium">{location.name}</p>
                <p className="text-xs text-muted">
                  {location.latitude.toFixed(5)}, {location.longitude.toFixed(5)} · {location.radius_meters}m
                  radius · starts {location.start_time.slice(0, 5)} · {location.grace_period_minutes}min grace
                  {location.overtime_start_time ? ` · overtime from ${location.overtime_start_time.slice(0, 5)}` : ""}
                </p>
              </div>
              <LocationStatusToggle locationId={location.id} status={location.status} />
            </div>
            <LocationOvertimeEditor locationId={location.id} current={location.overtime_start_time} />
          </Card>
        ))}
        {locations?.length === 0 && (
          <Card className="text-center text-muted">
            No work locations yet — add one to let employees clock in.
          </Card>
        )}
      </div>
    </div>
  );
}
