"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { markAllNotificationsRead, markNotificationRead } from "@/lib/notifications/actions";
import type { Database } from "@/lib/types/database.types";
import type { NotificationType } from "@/lib/types/enums";

type Notification = Omit<
  Database["public"]["Tables"]["notifications"]["Row"],
  "type"
> & {
  type: NotificationType;
};

const TYPE_ICON: Record<NotificationType, string> = {
  deduction_applied: "💸",
  leave_reviewed: "🗓️",
  leave_pending: "📝",
  day_close_summary: "📊",
  document_expiring: "📄",
  contract_expiring: "📑",
  new_message: "💬",
  pay_period_blocked: "🔒",
  bonus_awarded: "🎁",
  bonus_reversed: "↩️",
  deduction_reversed: "↩️",
  pay_summary: "🧾",
  payslip_ready: "📄",
};

/**
 * FR-NOT-01 to 04's "in-app notification center." Loads the recipient's
 * most recent notifications, then subscribes to Supabase Realtime so new
 * ones (e.g. a deduction just applied) appear without a page refresh —
 * same delivery mechanism as the message thread (FR-COM-03), applied
 * here to the notifications table instead.
 */
export function NotificationBell({ profileId }: { profileId: string }) {
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [open, setOpen] = useState(false);

  // FR-MSG-05: a message that arrives while its thread is already on screen
  // needs no bell entry — mark it read on arrival. A ref (not a dependency)
  // so navigating between pages doesn't tear down and re-create the
  // Realtime subscription.
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);
  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  useEffect(() => {
    const supabase = createClient();
    let cancelled = false;

    supabase
      .from("notifications")
      .select("*")
      .eq("profile_id", profileId)
      .order("created_at", { ascending: false })
      .limit(20)
      .returns<Notification[]>()
      .then(({ data }) => {
        if (!cancelled && data) setNotifications(data);
      });

    const channel = supabase
      .channel(`notifications:${profileId}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "notifications", filter: `profile_id=eq.${profileId}` },
        (payload) => {
          const incoming = payload.new as Notification;
          const viewingThread = incoming.type === "new_message" && incoming.link === pathnameRef.current;
          setNotifications((prev) =>
            [viewingThread ? { ...incoming, read_at: new Date().toISOString() } : incoming, ...prev].slice(0, 20),
          );
          if (viewingThread) void markNotificationRead(incoming.id);
        },
      )
      .subscribe();

    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, [profileId]);

  const unreadCount = notifications.filter((n) => !n.read_at).length;

  async function handleOpenNotification(notification: Notification) {
    if (!notification.read_at) {
      setNotifications((prev) =>
        prev.map((n) => (n.id === notification.id ? { ...n, read_at: new Date().toISOString() } : n)),
      );
      await markNotificationRead(notification.id);
    }
    setOpen(false);
  }

  async function handleMarkAllRead() {
    setNotifications((prev) => prev.map((n) => ({ ...n, read_at: n.read_at ?? new Date().toISOString() })));
    await markAllNotificationsRead();
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Notifications"
        className="relative flex h-9 w-9 items-center justify-center rounded-lg text-foreground/80 hover:bg-background"
      >
        <Bell size={18} strokeWidth={2} />
        {unreadCount > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-status-red px-1 text-[10px] font-semibold text-white">
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <>
          <button
            type="button"
            aria-label="Close notifications"
            className="fixed inset-0 z-10 cursor-default"
            onClick={() => setOpen(false)}
          />
          <div className="absolute right-0 z-20 mt-2 w-80 max-w-[90vw] rounded-xl border border-border bg-surface shadow-lg">
            <div className="flex items-center justify-between border-b border-border px-4 py-3">
              <span className="text-sm font-semibold">Notifications</span>
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={handleMarkAllRead}
                  className="text-xs font-medium text-primary hover:underline"
                >
                  Mark all read
                </button>
              )}
            </div>
            <div className="max-h-96 overflow-y-auto">
              {notifications.length === 0 && (
                <p className="px-4 py-6 text-center text-sm text-muted">Nothing yet.</p>
              )}
              {notifications.map((n) => (
                <Link
                  key={n.id}
                  href={n.link ?? "#"}
                  onClick={() => handleOpenNotification(n)}
                  className={cn(
                    "flex gap-3 border-b border-border px-4 py-3 text-sm last:border-0 hover:bg-background",
                    !n.read_at && "bg-primary/5",
                  )}
                >
                  <span className="text-base leading-none">{TYPE_ICON[n.type]}</span>
                  <span className="flex-1">
                    <span className="block font-medium">{n.title}</span>
                    <span className="block text-muted">{n.body}</span>
                  </span>
                  {!n.read_at && <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-primary" />}
                </Link>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
