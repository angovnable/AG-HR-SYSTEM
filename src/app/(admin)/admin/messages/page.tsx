import Link from "next/link";
import { Plus } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth/session";
import { Button } from "@/components/ui/button";
import { ConversationList, type InboxConversation } from "@/components/messaging/conversation-list";
import { InboxLiveUpdates } from "@/components/messaging/inbox-live-updates";
import { loadConversationPeople } from "@/lib/messaging/people";
import { sortByLastActivity } from "@/lib/messaging/format";

/**
 * FR-COM-01/02/05, FR-MSG-04. RLS (conversations_select ->
 * can_access_conversation()) already restricts this query to whatever the
 * signed-in Admin may see — every direct conversation in their org (org
 * staff have standing visibility, per can_access_conversation()'s
 * comment), plus every broadcast/department channel. Ordered by last
 * activity; <InboxLiveUpdates /> refreshes it when messages arrive.
 */
export default async function AdminMessagesPage() {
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
    <div className="space-y-6">
      <InboxLiveUpdates />
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Messages</h1>
          <p className="text-sm text-muted">Direct messages, broadcasts, and department channels</p>
        </div>
        <Link href="/admin/messages/new">
          <Button>
            <Plus size={16} strokeWidth={2} />
            New
          </Button>
        </Link>
      </div>

      <ConversationList
        conversations={conversations}
        people={people}
        currentProfileId={profile.id}
        basePath="/admin/messages"
        cardClassName="hover:bg-background"
      />
    </div>
  );
}
