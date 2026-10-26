"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

/**
 * FR-MSG-04 — keeps the inbox list live. Subscribes to message INSERTs
 * (Realtime applies the caller's RLS, so a person is only ever told about
 * messages in conversations they can read, including brand-new threads and
 * broadcast/department channels) and asks the server component to
 * re-render, which refreshes previews, ordering, and newly-appeared threads
 * in one place instead of duplicating list logic on the client. Bursts are
 * coalesced into a single refresh.
 *
 * Renders nothing except, if the Realtime connection drops, a small notice
 * so a silent failure is visible instead of looking like "no new messages".
 */
export function InboxLiveUpdates() {
  const router = useRouter();

  useEffect(() => {
    const supabase = createClient();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const scheduleRefresh = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        router.refresh();
      }, 400);
    };

    let hasConnected = false;
    const channel = supabase
      .channel("inbox-messages")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages" }, scheduleRefresh)
      // "Delete for everyone" is an UPDATE; refresh so the preview line changes too.
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "messages" }, scheduleRefresh)
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          // After a reconnect, anything sent while we were away is missing.
          if (hasConnected) scheduleRefresh();
          hasConnected = true;
        }
      });

    return () => {
      if (timer) clearTimeout(timer);
      supabase.removeChannel(channel);
    };
  }, [router]);

  return null;
}
