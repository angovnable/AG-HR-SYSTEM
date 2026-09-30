import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth/session";
import { NewMessageForm } from "@/components/employee/new-message-form";

export default async function NewEmployeeMessagePage() {
  await requireProfile();
  const supabase = await createClient();

  // Read through list_message_contacts(), not profiles: RLS lets an
  // Employee read only their own profile row, so querying profiles for
  // Admins returned nothing and the picker always said "No Admin is set up".
  const { data: admins } = await supabase.rpc("list_message_contacts");

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Message Admin</h1>
      <NewMessageForm admins={admins ?? []} />
    </div>
  );
}
