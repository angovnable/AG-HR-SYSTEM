"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireProfile, requireRole } from "@/lib/auth/session";
import type { Database } from "@/lib/types/database.types";

type MessageRow = Database["public"]["Tables"]["messages"]["Row"];

type ActionResult<T = undefined> =
  | (T extends undefined ? { ok: true } : { ok: true; data: T })
  | { ok: false; error: string };

/**
 * FR-COM-01 / FR-MSG-01..03 — find or create the direct thread between the
 * current user and `otherProfileId`.
 *
 * All of the logic lives in the start_direct_conversation() database
 * function (0018_messaging_repair.sql): it validates that both people are
 * active members of the same organization, enforces the who-can-message-
 * whom rule (Admins -> Employees, Employees -> Admin only), relies on a
 * unique pair key for "one direct thread per pair", and inserts both
 * participant rows atomically. Doing it client-side (insert conversation,
 * read it back, insert participants) is what broke thread creation for
 * Employees: they could not read the conversation back until they were a
 * participant. The function's error messages are written for end users, so
 * they are passed straight through.
 */
export async function getOrCreateDirectConversation(
  otherProfileId: string,
): Promise<ActionResult<{ conversationId: string }>> {
  await requireProfile();
  const supabase = await createClient();

  const { data, error } = await supabase.rpc("start_direct_conversation", {
    p_other_profile_id: otherProfileId,
  });

  if (error || !data) {
    return { ok: false, error: error?.message ?? "Could not start the conversation." };
  }
  revalidatePath("/admin/messages");
  revalidatePath("/me/messages");
  return { ok: true, data: { conversationId: data } };
}

/** FR-COM-02 — Admin starts a broadcast (all employees) or department channel. */
export async function createChannel(input: {
  scope: "broadcast" | "department";
  departmentId?: string;
  title: string;
}): Promise<ActionResult<{ conversationId: string }>> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  if (!input.title.trim()) return { ok: false, error: "Give the channel a name." };
  if (input.scope === "department" && !input.departmentId) {
    return { ok: false, error: "Choose a department." };
  }

  // One database call does the validation AND the insert. Do not turn this back
  // into `.insert(...).select("id")`: an INSERT ... RETURNING is also checked
  // against the SELECT policy, whose STABLE helper cannot see the row being
  // inserted, so it fails with "new row violates row-level security policy for
  // table conversations" (see 0034_channel_creation_and_message_delete.sql).
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_channel", {
    p_scope: input.scope,
    p_department_id: input.scope === "department" ? input.departmentId! : null,
    p_title: input.title,
  });

  if (error || !data) return { ok: false, error: error?.message ?? "Could not create the channel." };
  revalidatePath("/admin/messages");
  return { ok: true, data: { conversationId: data } };
}

/**
 * FR-MSG-06..10 — one message to many employees. Everything that matters
 * (admin-only, every recipient an active employee of the caller's own
 * organization, <= 200, all-or-nothing, one audit entry) is enforced inside
 * the send_bulk_message() database function (0020), so none of it is trusted
 * from the browser; this action just calls it and passes the user-facing
 * error text through.
 */
export async function sendBulkMessage(input: {
  recipientIds: string[];
  body?: string;
  /** Storage path of the single shared upload, {organization_id}/bulk/{file}. */
  imagePath?: string;
  asGroup: boolean;
  groupTitle?: string;
  selectionSummary?: string;
}): Promise<
  ActionResult<{ mode: "individual" | "group"; recipientCount: number; conversationId: string | null }>
> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("send_bulk_message", {
    p_recipient_ids: input.recipientIds,
    p_body: input.body?.trim() || null,
    p_image_path: input.imagePath ?? null,
    p_as_group: input.asGroup,
    p_group_title: input.groupTitle?.trim() || null,
    p_selection_summary: input.selectionSummary ?? null,
  });

  if (error || !data) return { ok: false, error: error?.message ?? "Could not send the message." };

  const result = data as { mode: "individual" | "group"; recipient_count: number; conversation_id: string | null };
  revalidatePath("/admin/messages");
  revalidatePath("/me/messages");
  return {
    ok: true,
    data: { mode: result.mode, recipientCount: result.recipient_count, conversationId: result.conversation_id },
  };
}

/**
 * FR-COM-01/02/04 — post a message, optionally with an already-uploaded
 * image path (see uploadMessageImage below — upload happens client-side
 * directly to Storage so large images don't round-trip through this
 * server action; this just records the resulting path).
 */
export async function sendMessage(input: {
  conversationId: string;
  body?: string;
  imagePath?: string;
}): Promise<ActionResult<MessageRow>> {
  const requester = await requireProfile();

  const body = input.body?.trim() || null;
  if (!body && !input.imagePath) {
    return { ok: false, error: "Write a message or attach an image." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("messages")
    .insert({
      conversation_id: input.conversationId,
      organization_id: requester.organization_id,
      sender_id: requester.id,
      body,
      image_url: input.imagePath ?? null,
    })
    .select("*")
    .single();

  if (error || !data) return { ok: false, error: error?.message ?? "Could not send the message." };
  revalidatePath(`/admin/messages/${input.conversationId}`);
  revalidatePath(`/me/messages/${input.conversationId}`);
  // The row is returned so the sender's own thread updates immediately,
  // independent of whether their Realtime connection is healthy.
  return { ok: true, data };
}

/** Resolves a stored image_url (storage path) to a short-lived signed URL for display. */
export async function getMessageImageUrl(path: string): Promise<ActionResult<{ url: string }>> {
  await requireProfile();
  const supabase = await createClient();
  const { data, error } = await supabase.storage
    .from("message-attachments")
    .createSignedUrl(path, 60 * 60);

  if (error || !data) return { ok: false, error: error?.message ?? "Could not load the image." };
  return { ok: true, data: { url: data.signedUrl } };
}

/**
 * "Delete for everyone" — only the sender can do this. The database function
 * blanks the message for every reader (sender and receiver(s) alike), keeps an
 * admin-only evidence copy, fixes the inbox preview and audits it. The
 * attached image file, if any, is then removed from storage here: the
 * database cannot safely delete storage objects, and the service-role client
 * is used because the path is only known to the (already authorised) sender.
 */
export async function deleteMessageForEveryone(messageId: string): Promise<ActionResult> {
  await requireProfile();
  const supabase = await createClient();

  const { data, error } = await supabase.rpc("delete_message_for_everyone", { p_message_id: messageId });
  if (error) return { ok: false, error: error.message };

  const imagePath = (data as { image_path?: string | null } | null)?.image_path;
  if (imagePath) {
    // Best effort: the message is already gone for everyone; a leftover file is
    // unreachable (nothing references its path any more).
    await createAdminClient().storage.from("message-attachments").remove([imagePath]);
  }

  revalidatePath("/admin/messages");
  revalidatePath("/me/messages");
  return { ok: true };
}
