import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { ApplicationPipeline } from "@/components/admin/application-pipeline";
import type { ApplicationStatus } from "@/lib/types/enums";

export default async function JobPostingDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const profile = await requireProfile();
  requireRole(profile, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();

  const { data: jobPosting } = await supabase
    .from("job_postings")
    .select("id, title, description, status, department_id, position_id")
    .eq("id", id)
    .single();

  if (!jobPosting) notFound();

  const { data: applications } = await supabase
    .from("applications")
    .select(
      "id, candidate_name, email, phone, resume_file_path, status, hired_profile_id, created_at",
    )
    .eq("job_posting_id", id)
    .order("created_at", { ascending: false })
    .returns<
      {
        id: string;
        candidate_name: string;
        email: string;
        phone: string | null;
        resume_file_path: string | null;
        status: ApplicationStatus;
        hired_profile_id: string | null;
        created_at: string;
      }[]
    >();

  const applicationIds = (applications ?? []).map((a) => a.id);
  const { data: interviews } =
    applicationIds.length > 0
      ? await supabase
          .from("interviews")
          .select("id, application_id, scheduled_at, interviewer_id, score, notes")
          .in("application_id", applicationIds)
          .order("scheduled_at")
      : { data: [] as never[] };

  const { data: orgStaff } = await supabase
    .from("profiles")
    .select("id, full_name")
    .in("role", ["org_admin", "hr_admin"])
    .eq("status", "active")
    .order("full_name");

  const { data: workLocations } = await supabase
    .from("work_locations")
    .select("id, name")
    .eq("status", "active")
    .order("name");

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">{jobPosting.title}</h1>
        {jobPosting.description && (
          <p className="text-sm text-muted">{jobPosting.description}</p>
        )}
      </div>

      <ApplicationPipeline
        jobPostingId={jobPosting.id}
        organizationId={profile.organization_id}
        applications={applications ?? []}
        interviews={interviews ?? []}
        interviewers={orgStaff ?? []}
        workLocations={workLocations ?? []}
      />
    </div>
  );
}
