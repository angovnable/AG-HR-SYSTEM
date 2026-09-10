import Link from "next/link";
import { Radio, Users } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth/session";
import { Card } from "@/components/ui/card";
import { conversationDisplayName, messagePreview } from "@/lib/messaging/format";
import type { ConversationType } from "@/lib/types/enums";

/**
 * FR-COM-01/02/05. RLS already limits this to conversations the
 * signed-in Employee is a direct participant of, plus every broadcast
 * channel and their own department's channel — see
 * can_access_conversation() in 0006_messaging.sql.
 */
export default async function EmployeeMessagesPage() {
  const profile = await requireProfile();
  const supabase = await createClient();

  const { data: conversations } = await supabase
    .from("conversations")
    .select("id, type, department, title, created_at, conversation_participants(profile_id, profiles(full_name))")
    .order("created_at", { ascending: false })
    .returns<
      {
        id: string;
        type: ConversationType;
        department: string | null;
        title: string | null;
        created_at: string;
        conversation_participants: { profile_id: string; profiles: { full_name: string } }[];
      }[]
    >();

  const conversationIds = (conversations ?? []).map((c) => c.id);
  const { data: lastMessages } = conversationIds.length
    ? await supabase
        .from("messages")
        .select("conversation_id, body, image_url, created_at")
        .in("conversation_id", conversationIds)
        .order("created_at", { ascending: false })
    : { data: [] as { conversation_id: string; body: string | null; image_url: string | null; created_at: string }[] };

  const lastMessageByConversation = new Map<string, { body: string | null; image_url: string | null; created_at: string }>();
  for (const m of lastMessages ?? []) {
    if (!lastMessageByConversation.has(m.conversation_id)) lastMessageByConversation.set(m.conversation_id, m);
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Messages</h1>
        <Link href="/me/messages/new" className="text-sm font-medium text-primary hover:underline">
          Message Admin
        </Link>
      </div>

      <div className="space-y-2">
        {(conversations ?? []).map((c) => {
          const otherParticipant =
            c.type === "direct"
              ? c.conversation_participants.find((p) => p.profile_id !== profile.id)
              : null;
          const otherName = (
            otherParticipant?.profiles as unknown as { full_name: string } | null
          )?.full_name;
          const last = lastMessageByConversation.get(c.id);

          return (
            <Link key={c.id} href={`/me/messages/${c.id}`}>
              <Card className="flex items-center gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                  {c.type === "broadcast" ? (
                    <Radio size={16} strokeWidth={2} />
                  ) : c.type === "department" ? (
                    <Users size={16} strokeWidth={2} />
                  ) : (
                    conversationDisplayName(c, otherName).charAt(0).toUpperCase()
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">
                    {conversationDisplayName(c, otherName)}
                  </span>
                  <span className="block truncate text-xs text-muted">
                    {last ? messagePreview(last) : "No messages yet"}
                  </span>
                </span>
              </Card>
            </Link>
          );
        })}
        {(conversations ?? []).length === 0 && (
          <Card className="text-center text-sm text-muted">No conversations yet.</Card>
        )}
      </div>
    </div>
  );
}
