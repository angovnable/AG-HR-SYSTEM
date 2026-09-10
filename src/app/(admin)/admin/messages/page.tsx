import Link from "next/link";
import { Plus, Radio, Users } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth/session";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { conversationDisplayName, messagePreview } from "@/lib/messaging/format";
import type { ConversationType } from "@/lib/types/enums";

/**
 * FR-COM-01/02/05. RLS (conversations_select -> can_access_conversation())
 * already restricts this query to whatever the signed-in Admin may see —
 * every direct conversation in their org (org staff have standing
 * visibility, per can_access_conversation()'s comment), plus every
 * broadcast/department channel.
 */
export default async function AdminMessagesPage() {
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
    <div className="space-y-6">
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
            <Link key={c.id} href={`/admin/messages/${c.id}`}>
              <Card className="flex items-center gap-3 hover:bg-background">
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
