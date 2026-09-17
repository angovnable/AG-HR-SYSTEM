import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { TrainingsManager } from "@/components/admin/trainings-manager";
import type { TrainingStatus } from "@/lib/types/enums";

export default async function AdminTrainingPage() {
  const profile = await requireProfile();
  requireRole(profile, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();

  const { data: trainings } = await supabase
    .from("trainings")
    .select("id, title, description, scheduled_date, cost, status, created_at")
    .order("scheduled_date", { ascending: false })
    .returns<
      {
        id: string;
        title: string;
        description: string | null;
        scheduled_date: string;
        cost: number | null;
        status: TrainingStatus;
        created_at: string;
      }[]
    >();

  // Attendee counts per session, resolved client-side — same
  // merge-in-JS approach the recruitment list page uses for application
  // counts, avoids a per-session query on a page that lists every one.
  const trainingIds = (trainings ?? []).map((t) => t.id);
  const { data: attendanceRows } =
    trainingIds.length > 0
      ? await supabase
          .from("training_attendance")
          .select("training_id, attended")
          .in("training_id", trainingIds)
      : { data: [] as { training_id: string; attended: boolean }[] };

  const countByTraining = new Map<string, { total: number; attended: number }>();
  for (const row of attendanceRows ?? []) {
    const existing = countByTraining.get(row.training_id) ?? { total: 0, attended: 0 };
    existing.total += 1;
    if (row.attended) existing.attended += 1;
    countByTraining.set(row.training_id, existing);
  }

  const sessions = (trainings ?? []).map((training) => ({
    ...training,
    attendeeCount: countByTraining.get(training.id)?.total ?? 0,
    attendedCount: countByTraining.get(training.id)?.attended ?? 0,
  }));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Training</h1>
        <p className="text-sm text-muted">
          Log a training session, add attendees, and record certificates on completion.
        </p>
      </div>

      <TrainingsManager sessions={sessions} />
    </div>
  );
}
