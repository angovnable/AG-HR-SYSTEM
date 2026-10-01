import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth/session";
import { MessageThread } from "@/components/messaging/message-thread";
import { conversationDisplayName, otherParticipantName } from "@/lib/messaging/format";
import { loadConversationHeader } from "@/lib/messaging/conversations";
import { loadConversationPeople } from "@/lib/messaging/people";

export default async function AdminMessageThreadPage({
  params,
}: {
  params: Promise<{ conversationId: string }>;
}) {
  const { conversationId } = await params;
  const profile = await requireProfile();
  const supabase = await createClient();

  const conversation = await loadConversationHeader(supabase, conversationId);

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
        {conversation.type === "group" && (
          <p className="text-xs text-muted">Group · {new Set(people.map((p) => p.profile_id)).size} people</p>
        )}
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
