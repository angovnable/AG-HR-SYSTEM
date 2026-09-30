import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/types/database.types";
import type { InboxConversation } from "@/components/messaging/conversation-list";
import type { ConversationType } from "@/lib/types/enums";

type Row = {
  id: string;
  type: ConversationType;
  title: string | null;
  created_at: string;
  last_message_at: string | null;
  last_message_preview: string | null;
  departments: { name: string } | null;
};

/**
 * Conversations visible to the caller (RLS), with `department` set to the
 * LIVE name of the channel's department (conversations.department_id ->
 * departments.name). The legacy conversations.department text is no longer read.
 */
export async function loadInboxConversations(
  supabase: SupabaseClient<Database>,
): Promise<InboxConversation[]> {
  const { data } = await supabase
    .from("conversations")
    .select("id, type, title, created_at, last_message_at, last_message_preview, departments(name)")
    .returns<Row[]>();
  return (data ?? []).map(({ departments, ...c }) => ({ ...c, department: departments?.name ?? null }));
}

export async function loadConversationHeader(
  supabase: SupabaseClient<Database>,
  conversationId: string,
): Promise<{ id: string; type: ConversationType; department: string | null; title: string | null } | null> {
  const { data } = await supabase
    .from("conversations")
    .select("id, type, title, departments(name)")
    .eq("id", conversationId)
    .maybeSingle<{ id: string; type: ConversationType; title: string | null; departments: { name: string } | null }>();
  if (!data) return null;
  return { id: data.id, type: data.type, title: data.title, department: data.departments?.name ?? null };
}
