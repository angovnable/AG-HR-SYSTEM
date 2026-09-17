import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { StatusBadge } from "@/components/ui/status-badge";
import { TrainingAttendanceManager } from "@/components/admin/training-attendance-manager";
import type { TrainingStatus } from "@/lib/types/enums";

export default async function TrainingDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const profile = await requireProfile();
  requireRole(profile, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();

  const { data: training } = await supabase
    .from("trainings")
    .select("id, title, description, scheduled_date, cost, status")
    .eq("id", id)
    .single<{
      id: string;
      title: string;
      description: string | null;
      scheduled_date: string;
      cost: number | null;
      status: TrainingStatus;
    }>();

  if (!training) notFound();

  const { data: attendance } = await supabase
    .from("training_attendance")
    .select("id, profile_id, attended, certificate_file_path")
    .eq("training_id", id)
    .returns<
      { id: string; profile_id: string; attended: boolean; certificate_file_path: string | null }[]
    >();

  const { data: employees } = await supabase
    .from("profiles")
    .select("id, full_name")
    .eq("role", "employee")
    .eq("status", "active")
    .order("full_name");

  const attendeeIds = new Set((attendance ?? []).map((a) => a.profile_id));
  const nameById = new Map((employees ?? []).map((e) => [e.id, e.full_name]));

  const attendees = (attendance ?? [])
    .map((a) => ({ ...a, full_name: nameById.get(a.profile_id) ?? "Unknown" }))
    .sort((a, b) => a.full_name.localeCompare(b.full_name));

  const availableEmployees = (employees ?? []).filter((e) => !attendeeIds.has(e.id));

  return (
    <div className="space-y-6">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold">{training.title}</h1>
          <StatusBadge status={training.status} />
        </div>
        <p className="text-sm text-muted">
          {training.scheduled_date}
          {training.cost != null ? ` · KES ${training.cost.toLocaleString()}` : ""}
        </p>
        {training.description && <p className="mt-1 text-sm text-muted">{training.description}</p>}
      </div>

      <TrainingAttendanceManager
        trainingId={training.id}
        organizationId={profile.organization_id}
        attendees={attendees}
        availableEmployees={availableEmployees}
      />
    </div>
  );
}
