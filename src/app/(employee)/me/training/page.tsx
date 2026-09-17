import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth/session";
import { Card } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/status-badge";
import { DownloadCertificateButton } from "@/components/employee/download-certificate-button";
import type { TrainingStatus } from "@/lib/types/enums";

export default async function MyTrainingPage() {
  const profile = await requireProfile();
  const supabase = await createClient();

  const { data: attendance } = await supabase
    .from("training_attendance")
    .select("id, training_id, attended, certificate_file_path")
    .eq("profile_id", profile.id)
    .returns<
      { id: string; training_id: string; attended: boolean; certificate_file_path: string | null }[]
    >();

  const trainingIds = (attendance ?? []).map((a) => a.training_id);
  const { data: trainings } =
    trainingIds.length > 0
      ? await supabase
          .from("trainings")
          .select("id, title, description, scheduled_date, status")
          .in("id", trainingIds)
          .order("scheduled_date", { ascending: false })
          .returns<
            { id: string; title: string; description: string | null; scheduled_date: string; status: TrainingStatus }[]
          >()
      : { data: [] as { id: string; title: string; description: string | null; scheduled_date: string; status: TrainingStatus }[] };

  const attendanceByTraining = new Map((attendance ?? []).map((a) => [a.training_id, a]));

  const rows = (trainings ?? []).map((training) => ({
    training,
    attendance: attendanceByTraining.get(training.id)!,
  }));

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Training</h1>
        <p className="text-sm text-muted">
          Sessions you&apos;ve been added to, whether you attended, and any certificate on file.
        </p>
      </div>

      <div className="space-y-2">
        {rows.map(({ training, attendance: a }) => (
          <Card key={training.id} className="space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-sm font-medium">{training.title}</p>
                <p className="text-xs text-muted">{training.scheduled_date}</p>
              </div>
              <StatusBadge status={training.status} />
            </div>
            {training.description && <p className="text-xs text-muted">{training.description}</p>}
            <div className="flex items-center justify-between gap-2 border-t border-border pt-2">
              <span
                className={
                  a.attended ? "text-xs font-medium text-status-green" : "text-xs text-muted"
                }
              >
                {a.attended ? "Attended" : "Not marked attended yet"}
              </span>
              {a.certificate_file_path && (
                <DownloadCertificateButton filePath={a.certificate_file_path} />
              )}
            </div>
          </Card>
        ))}
        {rows.length === 0 && (
          <Card className="text-center text-sm text-muted">No training sessions yet.</Card>
        )}
      </div>
    </div>
  );
}
