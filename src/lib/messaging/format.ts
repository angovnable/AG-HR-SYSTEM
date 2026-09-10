/**
 * Pure display-formatting helpers for conversations, kept out of
 * components/actions so they're unit-testable without a Supabase client —
 * same reasoning as lib/attendance/classify.ts and lib/leave/working-days.ts.
 */

import type { ConversationType } from "@/lib/types/enums";

export type ConversationSummary = {
  type: ConversationType;
  department: string | null;
  title: string | null;
};

/**
 * What to show in a conversation list/header. For a direct conversation
 * the caller passes the *other* participant's name (there is no single
 * canonical title stored for direct threads — see conversations.title's
 * comment in 0006_messaging.sql); broadcast/department conversations use
 * their stored title, falling back to a generated label if one was
 * somehow left blank.
 */
export function conversationDisplayName(
  conversation: ConversationSummary,
  otherParticipantName?: string | null,
): string {
  if (conversation.type === "direct") {
    return otherParticipantName?.trim() || "Direct message";
  }
  if (conversation.title?.trim()) return conversation.title;
  if (conversation.type === "department") {
    return conversation.department ? `${conversation.department} department` : "Department broadcast";
  }
  return "All staff broadcast";
}

/** Short one-line preview for a conversation list row. */
export function messagePreview(message: { body: string | null; image_url: string | null }): string {
  if (message.body?.trim()) {
    return message.body.length > 80 ? `${message.body.slice(0, 79)}…` : message.body;
  }
  if (message.image_url) return "📷 Image";
  return "";
}
