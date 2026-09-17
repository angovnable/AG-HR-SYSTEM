import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { PerformanceManager } from "@/components/admin/performance-manager";
import type { KpiTargetType, ReviewCycle, RowStatus } from "@/lib/types/enums";

export default async function AdminPerformancePage() {
  const profile = await requireProfile();
  requireRole(profile, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();

  const [{ data: departments }, { data: kpis }, { data: settings }] = await Promise.all([
    supabase.from("departments").select("id, name").eq("status", "active").order("name"),
    supabase
      .from("kpi_definitions")
      .select("id, name, description, department_id, target_type, status")
      .order("name")
      .returns<
        {
          id: string;
          name: string;
          description: string | null;
          department_id: string | null;
          target_type: KpiTargetType;
          status: RowStatus;
        }[]
      >(),
    supabase
      .from("organization_settings")
      .select("performance_review_cycle")
      .eq("organization_id", profile.organization_id)
      .single<{ performance_review_cycle: ReviewCycle }>(),
  ]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Performance</h1>
        <p className="text-sm text-muted">
          Define KPIs, set the review cycle length, and open review cycles for your employees.
          Completion tracking lives on the{" "}
          <a href="/admin/reports/performance" className="underline underline-offset-2">
            Reports
          </a>{" "}
          page.
        </p>
      </div>

      <PerformanceManager
        departments={departments ?? []}
        kpis={kpis ?? []}
        reviewCycle={settings?.performance_review_cycle ?? "annual"}
      />
    </div>
  );
}
