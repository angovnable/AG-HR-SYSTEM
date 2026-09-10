import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth/session";
import { MessageThread } from "@/components/messaging/message-thread";
import { conversationDisplayName } from "@/lib/messaging/format";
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
    .select("id, type, department, title, conversation_participants(profile_id, profiles(full_name))")
    .eq("id", conversationId)
    .maybeSingle<{
      id: string;
      type: ConversationType;
      department: string | null;
      title: string | null;
      conversation_participants: { profile_id: string; profiles: { full_name: string } }[];
    }>();

  if (!conversation) notFound(); // RLS makes an inaccessible id look identical to a nonexistent one

  const { data: messages } = await supabase
    .from("messages")
    .select("*")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: true })
    .limit(200);

  const senderIds = Array.from(new Set((messages ?? []).map((m) => m.sender_id)));
  const { data: senders } = senderIds.length
    ? await supabase.from("profiles").select("id, full_name").in("id", senderIds)
    : { data: [] as { id: string; full_name: string }[] };
  const senderNames = Object.fromEntries((senders ?? []).map((s) => [s.id, s.full_name]));

  const otherParticipant =
    conversation.type === "direct"
      ? conversation.conversation_participants.find((p) => p.profile_id !== profile.id)
      : null;
  const otherName = (otherParticipant?.profiles as unknown as { full_name: string } | null)?.full_name;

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
