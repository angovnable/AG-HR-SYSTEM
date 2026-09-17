import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { JobPostingsManager } from "@/components/admin/job-postings-manager";
import type { JobPostingStatus } from "@/lib/types/enums";

export default async function RecruitmentPage() {
  const profile = await requireProfile();
  requireRole(profile, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();

  const { data: jobPostings } = await supabase
    .from("job_postings")
    .select("id, title, department_id, position_id, status, created_at")
    .order("created_at", { ascending: false })
    .returns<
      {
        id: string;
        title: string;
        department_id: string | null;
        position_id: string | null;
        status: JobPostingStatus;
        created_at: string;
      }[]
    >();

  const { data: departments } = await supabase
    .from("departments")
    .select("id, name")
    .eq("status", "active")
    .order("name");

  const { data: positions } = await supabase
    .from("positions")
    .select("id, department_id, title")
    .eq("status", "active")
    .order("title");

  // Application counts per posting, resolved client-side (same
  // merge-in-JS approach the documents page uses for employee names) —
  // avoids a per-posting query on a page that lists every posting.
  const jobPostingIds = (jobPostings ?? []).map((j) => j.id);
  const { data: applicationCounts } =
    jobPostingIds.length > 0
      ? await supabase
          .from("applications")
          .select("id, job_posting_id, status")
          .in("job_posting_id", jobPostingIds)
      : { data: [] as { id: string; job_posting_id: string; status: string }[] };

  const countByPosting = new Map<string, { total: number; hired: number }>();
  for (const app of applicationCounts ?? []) {
    const existing = countByPosting.get(app.job_posting_id) ?? { total: 0, hired: 0 };
    existing.total += 1;
    if (app.status === "hired") existing.hired += 1;
    countByPosting.set(app.job_posting_id, existing);
  }

  const postings = (jobPostings ?? []).map((posting) => ({
    ...posting,
    applicationCount: countByPosting.get(posting.id)?.total ?? 0,
    hiredCount: countByPosting.get(posting.id)?.hired ?? 0,
  }));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Recruitment</h1>
        <p className="text-sm text-muted">
          Post an internal job record, add candidates manually, and track them through
          interview to hire.
        </p>
      </div>

      <JobPostingsManager
        postings={postings}
        departments={departments ?? []}
        positions={positions ?? []}
      />
    </div>
  );
}
