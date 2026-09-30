import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth/session";
import { MessageThread } from "@/components/messaging/message-thread";
import { conversationDisplayName, otherParticipantName } from "@/lib/messaging/format";
import { loadConversationPeople } from "@/lib/messaging/people";
import type { ConversationType } from "@/lib/types/enums";

export default async function AdminMessageThreadPage({
  params,
}: {
  params: Promise<{ conversationId: string }>;
}) {
  const { conversationId } = await params;
  const profile = await requireProfile();
  const supabase = await createClient();

  const { data: conversation } = await supabase
    .from("conversations")
    .select("id, type, department, title")
    .eq("id", conversationId)
    .maybeSingle<{
      id: string;
      type: ConversationType;
      department: string | null;
      title: string | null;
    }>();

  if (!conversation) notFound(); // RLS makes an inaccessible id look identical to a nonexistent one

  const { data: messages } = await supabase
    .from("messages")
    .select("*")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: true })
    .limit(200);

  // Names for participants and every sender come from conversation_people():
  // an Employee cannot read other people's profile rows directly, so the old
  // profiles lookup showed "Unknown" for the Admin on the other end.
  const people = await loadConversationPeople(supabase, [conversationId], { includeSenders: true });
  const senderNames = Object.fromEntries(people.map((person) => [person.profile_id, person.full_name]));
  const otherName =
    conversation.type === "direct" ? otherParticipantName(people, profile.id) : undefined;

  // FR-COM-02: only org staff may post into broadcast/department
  // channels; the (admin) route layout's requireRole() already
  // guarantees everyone reaching this page is org staff, so posting is
  // always allowed here (unlike the Employee-side thread page).
  const canPost = true;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold">{conversationDisplayName(conversation, otherName)}</h1>
      </div>
      <MessageThread
        conversationId={conversationId}
        organizationId={profile.organization_id}
        currentProfileId={profile.id}
        canPost={canPost}
        initialMessages={messages ?? []}
        senderNames={senderNames}
      />
    </div>
  );
}
