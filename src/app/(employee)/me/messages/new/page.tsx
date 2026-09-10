import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth/session";
import { NewMessageForm } from "@/components/employee/new-message-form";

export default async function NewEmployeeMessagePage() {
  await requireProfile();
  const supabase = await createClient();

  const { data: admins } = await supabase
    .from("profiles")
    .select("id, full_name, job_title")
    .in("role", ["org_admin", "hr_admin"])
    .eq("status", "active")
    .order("full_name");

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Message Admin</h1>
      <NewMessageForm admins={admins ?? []} />
    </div>
  );
}
