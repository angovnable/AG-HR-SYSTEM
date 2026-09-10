"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth/session";

type ActionResult = { ok: true } | { ok: false; error: string };

/** Marks a single notification as read (tapping it in the notification center). */
export async function markNotificationRead(notificationId: string): Promise<ActionResult> {
  const requester = await requireProfile();
  const supabase = await createClient();

  const { error } = await supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("id", notificationId)
    .eq("profile_id", requester.id)
    .is("read_at", null);

  if (error) return { ok: false, error: error.message };
  revalidatePath("/", "layout");
  return { ok: true };
}

/** "Mark all as read" from the notification-bell dropdown. */
export async function markAllNotificationsRead(): Promise<ActionResult> {
  const requester = await requireProfile();
  const supabase = await createClient();

  const { error } = await supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("profile_id", requester.id)
    .is("read_at", null);

  if (error) return { ok: false, error: error.message };
  revalidatePath("/", "layout");
  return { ok: true };
}
