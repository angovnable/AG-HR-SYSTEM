import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/types/database.types";

export type ConversationPerson = { conversation_id: string; profile_id: string; full_name: string };

/**
 * Display names for the people in a set of conversations, read through the
 * conversation_people() database function.
 *
 * Why not just embed profiles(full_name) in the conversations query? A plain
 * Employee can only read their own profiles row (profiles_select), so the
 * embed silently came back null for the Admin on the other end of every
 * thread ("Direct message" / "Unknown"). The function returns names only,
 * and only for conversations the caller can already access
 * (can_access_conversation()), so it widens nothing.
 *
 * Pass includeSenders when you need names for everyone who has posted (the
 * thread view); the inbox only needs participants.
 */
export async function loadConversationPeople(
  supabase: SupabaseClient<Database>,
  conversationIds: string[],
  options: { includeSenders?: boolean } = {},
): Promise<ConversationPerson[]> {
  if (conversationIds.length === 0) return [];
  const { data } = await supabase.rpc("conversation_people", {
    p_conversation_ids: conversationIds,
    p_include_senders: options.includeSenders ?? false,
  });
  return data ?? [];
}
