import Link from "next/link";
import { Radio, Users } from "lucide-react";
import { Card } from "@/components/ui/card";
import { conversationDisplayName, otherParticipantName } from "@/lib/messaging/format";
import type { ConversationPerson } from "@/lib/messaging/people";
import type { ConversationType } from "@/lib/types/enums";

export type InboxConversation = {
  id: string;
  type: ConversationType;
  department: string | null;
  title: string | null;
  created_at: string;
  last_message_at: string | null;
  last_message_preview: string | null;
};

/**
 * Shared inbox rows for the Admin and Employee message lists. Already
 * sorted by the caller (sortByLastActivity); names come from
 * conversation_people() so an Employee sees the Admin's name too.
 */
export function ConversationList({
  conversations,
  people,
  currentProfileId,
  basePath,
  cardClassName,
}: {
  conversations: InboxConversation[];
  people: ConversationPerson[];
  currentProfileId: string;
  basePath: "/admin/messages" | "/me/messages";
  cardClassName?: string;
}) {
  return (
    <div className="space-y-2">
      {conversations.map((c) => {
        const otherName =
          c.type === "direct"
            ? otherParticipantName(
                people.filter((p) => p.conversation_id === c.id),
                currentProfileId,
              )
            : undefined;
        const name = conversationDisplayName(c, otherName);

        return (
          <Link key={c.id} href={`${basePath}/${c.id}`}>
            <Card className={`flex items-center gap-3 ${cardClassName ?? ""}`}>
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                {c.type === "broadcast" ? (
                  <Radio size={16} strokeWidth={2} />
                ) : c.type === "department" || c.type === "group" ? (
                  <Users size={16} strokeWidth={2} />
                ) : (
                  name.charAt(0).toUpperCase()
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{name}</span>
                <span className="block truncate text-xs text-muted">
                  {c.last_message_preview ? c.last_message_preview : "No messages yet"}
                </span>
              </span>
            </Card>
          </Link>
        );
      })}
      {conversations.length === 0 && (
        <Card className="text-center text-sm text-muted">No conversations yet.</Card>
      )}
    </div>
  );
}
