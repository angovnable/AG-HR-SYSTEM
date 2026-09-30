import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth/session";
import { ConversationList, type InboxConversation } from "@/components/messaging/conversation-list";
import { InboxLiveUpdates } from "@/components/messaging/inbox-live-updates";
import { loadConversationPeople } from "@/lib/messaging/people";
import { sortByLastActivity } from "@/lib/messaging/format";

/**
 * FR-COM-01/02/05, FR-MSG-04. RLS already limits this to conversations the
 * signed-in Employee is a direct participant of, plus every broadcast
 * channel and their own department's channel — see
 * can_access_conversation() in 0006_messaging.sql. Names for the Admin on
 * the other end come from conversation_people(): an Employee cannot read
 * Admin profile rows directly.
 */
export default async function EmployeeMessagesPage() {
  const profile = await requireProfile();
  const supabase = await createClient();

  const { data } = await supabase
    .from("conversations")
    .select("id, type, department, title, created_at, last_message_at, last_message_preview")
    .returns<InboxConversation[]>();

  const conversations = sortByLastActivity(data ?? []);
  const people = await loadConversationPeople(
    supabase,
    conversations.filter((c) => c.type === "direct").map((c) => c.id),
  );

  return (
    <div className="space-y-4">
      <InboxLiveUpdates />
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Messages</h1>
        <Link href="/me/messages/new" className="text-sm font-medium text-primary hover:underline">
          Message Admin
        </Link>
      </div>

      <ConversationList
        conversations={conversations}
        people={people}
        currentProfileId={profile.id}
        basePath="/me/messages"
      />
    </div>
  );
}
