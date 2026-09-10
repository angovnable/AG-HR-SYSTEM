import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth/session";
import { NewConversationForm } from "@/components/admin/new-conversation-form";

export default async function NewConversationPage() {
  await requireProfile();
  const supabase = await createClient();

  const { data: employees } = await supabase
    .from("profiles")
    .select("id, full_name, department")
    .eq("role", "employee")
    .eq("status", "active")
    .order("full_name");

  const departments = Array.from(
    new Set((employees ?? []).map((e) => e.department).filter((d): d is string => Boolean(d))),
  ).sort();

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">New conversation</h1>
      <NewConversationForm employees={employees ?? []} departments={departments} />
    </div>
  );
}
