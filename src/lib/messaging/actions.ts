"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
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

  const supabase = await createClient();
  if (input.scope === "department") {
    const { data: department } = await supabase
      .from("departments")
      .select("id")
      .eq("id", input.departmentId!)
      .eq("organization_id", requester.organization_id)
      .eq("status", "active")
      .maybeSingle();
    if (!department) return { ok: false, error: "Choose an active department from your organization." };
  }
  const { data, error } = await supabase
    .from("conversations")
    .insert({
      organization_id: requester.organization_id,
      type: input.scope,
      department_id: input.scope === "department" ? input.departmentId : null,
      title: input.title,
      created_by: requester.id,
    })
    .select("id")
    .single();

  if (error || !data) return { ok: false, error: error?.message ?? "Could not create the channel." };
  revalidatePath("/admin/messages");
  return { ok: true, data: { conversationId: data.id } };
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
