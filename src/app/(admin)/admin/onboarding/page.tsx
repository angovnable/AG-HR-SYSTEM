import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { OnboardingManager } from "@/components/admin/onboarding-manager";
import type { RowStatus } from "@/lib/types/enums";

export default async function OnboardingPage() {
  const profile = await requireProfile();
  requireRole(profile, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();

  const { data: template } = await supabase
    .from("onboarding_checklists")
    .select("id, task_name, sort_order, status")
    .order("sort_order")
    .returns<{ id: string; task_name: string; sort_order: number; status: RowStatus }[]>();

  const { data: tasks } = await supabase
    .from("onboarding_tasks")
    .select("id, profile_id, task_name, completed_at")
    .order("created_at");

  // Resolve hire names client-side, same merge-in-JS approach the
  // documents page uses for employee names (documents don't carry the
  // employee's name directly, and neither do these tasks).
  const profileIds = [...new Set((tasks ?? []).map((t) => t.profile_id))];
  const { data: names } =
    profileIds.length > 0
      ? await supabase
          .from("profiles")
          .select("id, full_name")
          .in("id", profileIds)
          .returns<{ id: string; full_name: string }[]>()
      : { data: [] as { id: string; full_name: string }[] };
  const nameById = new Map((names ?? []).map((n) => [n.id, n.full_name]));

  const hires = profileIds.map((profileId) => ({
    profileId,
    fullName: nameById.get(profileId) ?? "Unknown",
    tasks: (tasks ?? [])
      .filter((t) => t.profile_id === profileId)
      .map((t) => ({ id: t.id, task_name: t.task_name, completed_at: t.completed_at })),
  }));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Onboarding</h1>
        <p className="text-sm text-muted">
          Manage the standing checklist template and track completion for every new hire.
        </p>
      </div>

      <OnboardingManager template={template ?? []} hires={hires} />
    </div>
  );
}
