import Link from "next/link";
import { Plus } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

export default async function SuperAdminDashboardPage() {
  const supabase = await createClient();
  // No .eq("id", ...) filter — organizations_select's is_super_admin()
  // branch returns every organization for this caller.
  const { data: organizations } = await supabase
    .from("organizations")
    .select("id, name, status, created_at")
    .order("created_at", { ascending: false });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Organizations</h1>
          <p className="text-sm text-muted">
            {organizations?.length ?? 0} organization
            {organizations?.length === 1 ? "" : "s"} on the platform
          </p>
        </div>
        <Link href="/super-admin/organizations/new">
          <Button>
            <Plus size={16} />
            New organization
          </Button>
        </Link>
      </div>

      <div className="space-y-3">
        {organizations?.map((org) => (
          <Card key={org.id} className="flex items-center justify-between">
            <div>
              <p className="font-medium">{org.name}</p>
              <p className="text-xs text-muted">
                Created {new Date(org.created_at).toLocaleDateString()}
              </p>
            </div>
            <span
              className={
                org.status === "active"
                  ? "text-status-green text-sm"
                  : "text-status-red text-sm"
              }
            >
              {org.status === "active" ? "Active" : "Inactive"}
            </span>
          </Card>
        ))}
        {organizations?.length === 0 && (
          <Card className="text-center text-muted">
            No organizations yet.
          </Card>
        )}
      </div>
    </div>
  );
}
