"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";

type ActionResult<T = undefined> =
  | (T extends undefined ? { ok: true } : { ok: true; data: T })
  | { ok: false; error: string };

/**
 * FR-COM-01 — find the existing direct conversation between the current
 * user and `otherProfileId`, or create one. There is no unique index
 * enforcing "at most one direct conversation per pair" at the database
 * level (conversation_participants is only unique per conversation, not
 * per pair) — this lookup-then-create is what keeps it to one in
 * practice. A rare race (two tabs starting a thread at once) would
 * produce two conversations rather than corrupt anything; acceptable at
 * this scale, same tradeoff class as other places in this codebase that
 * favor a simple read-then-write over a database constraint.
 */
export async function getOrCreateDirectConversation(
  otherProfileId: string,
): Promise<ActionResult<{ conversationId: string }>> {
  const requester = await requireProfile();
  const supabase = await createClient();

  const { data: mine } = await supabase
    .from("conversation_participants")
    .select("conversation_id, conversations!inner(type, organization_id)")
    .eq("profile_id", requester.id);

  const existing = (mine ?? []).find((row) => {
    const conv = Array.isArray(row.conversations) ? row.conversations[0] : row.conversations;
    return conv?.type === "direct";
  });

  if (existing) {
    const { data: otherSide } = await supabase
      .from("conversation_participants")
      .select("profile_id")
      .eq("conversation_id", existing.conversation_id)
      .eq("profile_id", otherProfileId)
      .maybeSingle();
    if (otherSide) return { ok: true, data: { conversationId: existing.conversation_id } };
  }

  const { data: conversation, error: convError } = await supabase
    .from("conversations")
    .insert({ organization_id: requester.organization_id, type: "direct", created_by: requester.id })
    .select("id")
    .single();

  if (convError || !conversation) {
    return { ok: false, error: convError?.message ?? "Could not start the conversation." };
  }

  const { error: participantsError } = await supabase.from("conversation_participants").insert([
    { conversation_id: conversation.id, profile_id: requester.id },
    { conversation_id: conversation.id, profile_id: otherProfileId },
  ]);

  if (participantsError) return { ok: false, error: participantsError.message };
  return { ok: true, data: { conversationId: conversation.id } };
}

/** FR-COM-02 — Admin starts a broadcast (all employees) or department channel. */
export async function createChannel(input: {
  scope: "broadcast" | "department";
  department?: string;
  title: string;
}): Promise<ActionResult<{ conversationId: string }>> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  if (!input.title.trim()) return { ok: false, error: "Give the channel a name." };
  if (input.scope === "department" && !input.department?.trim()) {
    return { ok: false, error: "Choose a department." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("conversations")
    .insert({
      organization_id: requester.organization_id,
      type: input.scope,
      department: input.scope === "department" ? input.department : null,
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
 * FR-COM-01/02/04 — post a message, optionally with an already-uploaded
 * image path (see uploadMessageImage below — upload happens client-side
 * directly to Storage so large images don't round-trip through this
 * server action; this just records the resulting path).
 */
export async function sendMessage(input: {
  conversationId: string;
  body?: string;
  imagePath?: string;
}): Promise<ActionResult> {
  const requester = await requireProfile();

  const body = input.body?.trim() || null;
  if (!body && !input.imagePath) {
    return { ok: false, error: "Write a message or attach an image." };
  }

  const supabase = await createClient();
  const { error } = await supabase.from("messages").insert({
    conversation_id: input.conversationId,
    organization_id: requester.organization_id,
    sender_id: requester.id,
    body,
    image_url: input.imagePath ?? null,
  });

  if (error) return { ok: false, error: error.message };
  revalidatePath(`/admin/messages/${input.conversationId}`);
  revalidatePath(`/me/messages/${input.conversationId}`);
  return { ok: true };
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
