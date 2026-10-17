"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell, ChevronDown, ChevronRight } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { markAllNotificationsRead, markNotificationRead } from "@/lib/notifications/actions";
import type { Database } from "@/lib/types/database.types";
import type { NotificationType } from "@/lib/types/enums";
import { groupBellEntries, nairobiDateKey } from "@/lib/notifications/group";
import { formatKes } from "@/lib/payroll/lateness-message";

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
  lateness_deduction_admin: "⏰",
  company_closure: "🏢",
  overtime_pending: "🕘",
  overtime_approved: "⏱️",
  overtime_rejected: "🚫",
  overtime_reversed: "↩️",
  night_shift_applied: "🌙",
  night_shift_approved: "🌙",
  night_shift_rejected: "🚫",
  night_shift_reversed: "↩️",
};

/** The bell fetches more than it once did because same-day lateness items are collapsed into groups. */
const BELL_LIMIT = 50;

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
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());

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
      .limit(BELL_LIMIT)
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
            [viewingThread ? { ...incoming, read_at: new Date().toISOString() } : incoming, ...prev].slice(0, BELL_LIMIT),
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
  const entries = groupBellEntries(notifications);

  function toggleGroup(key: string) {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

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

  function renderItem(n: Notification) {
    return (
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
    );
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
              {entries.map((entry) => {
                if (entry.kind === "single") return renderItem(entry.item);
                const expanded = expandedGroups.has(entry.key);
                const unread = entry.items.filter((i) => !i.read_at).length;
                return (
                  <div key={entry.key} className="border-b border-border last:border-0">
                    <button
                      type="button"
                      onClick={() => toggleGroup(entry.key)}
                      aria-expanded={expanded}
                      className={cn(
                        "flex w-full gap-3 px-4 py-3 text-left text-sm hover:bg-background",
                        unread > 0 && "bg-primary/5",
                      )}
                    >
                      <span className="text-base leading-none">{TYPE_ICON[entry.type as NotificationType]}</span>
                      <span className="flex-1">
                        <span className="block font-medium">
                          {entry.items.length} late arrival deductions
                          {entry.dateKey === nairobiDateKey(new Date().toISOString()) ? " today" : ` on ${entry.dateKey}`}
                        </span>
                        <span className="block text-muted">
                          {entry.totalKes != null ? `${formatKes(entry.totalKes)} in total. ` : ""}
                          {expanded ? "Tap to hide who" : "Tap to see who"}
                        </span>
                      </span>
                      {unread > 0 && (
                        <span className="mt-0.5 h-fit rounded-full bg-primary px-1.5 text-[10px] font-semibold text-white">
                          {unread}
                        </span>
                      )}
                      {expanded ? <ChevronDown size={16} className="mt-0.5 shrink-0" /> : <ChevronRight size={16} className="mt-0.5 shrink-0" />}
                    </button>
                    {expanded && (
                      <div className="border-t border-border bg-background/50 pl-4">
                        {entry.items.map((n) => renderItem(n))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
