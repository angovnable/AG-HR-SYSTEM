import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth/session";
import { NewConversationForm } from "@/components/admin/new-conversation-form";

export default async function NewConversationPage() {
  await requireProfile();
  const supabase = await createClient();

  // Employee list goes through list_message_contacts() so department names
  // come from department_id (the legacy text column is frozen).
  const { data: contacts } = await supabase.rpc("list_message_contacts");
  const employees = (contacts ?? []).map((c) => ({ id: c.id, full_name: c.full_name, department: c.department }));

  const { data: departments } = await supabase
    .from("departments")
    .select("id, name")
    .eq("status", "active")
    .order("name");

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">New conversation</h1>
      <NewConversationForm employees={employees} departments={departments ?? []} />
    </div>
  );
}
